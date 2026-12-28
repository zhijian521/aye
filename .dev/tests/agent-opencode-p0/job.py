import ctypes as c
from ctypes import wintypes as t
from hashlib import file_digest
from pathlib import Path
import json, os, queue, shutil, socket, subprocess, tempfile, threading, time
from urllib.parse import urlsplit

kernel = c.WinDLL("kernel32", use_last_error=True)
signatures = {
    "CreateJobObjectW": ([c.c_void_p, t.LPCWSTR], t.HANDLE),
    "SetInformationJobObject": ([t.HANDLE, c.c_int, c.c_void_p, t.DWORD], t.BOOL),
    "QueryInformationJobObject": ([t.HANDLE, c.c_int, c.c_void_p, t.DWORD, c.c_void_p], t.BOOL),
    "AssignProcessToJobObject": ([t.HANDLE, t.HANDLE], t.BOOL),
    "CloseHandle": ([t.HANDLE], t.BOOL),
}
for name, (args, result) in signatures.items():
    func = getattr(kernel, name)
    func.argtypes, func.restype = args, result

class Basic(c.Structure):
    _fields_ = [
        ("user", c.c_longlong), ("job", c.c_longlong), ("flags", t.DWORD),
        ("min_mem", c.c_size_t), ("max_mem", c.c_size_t), ("processes", t.DWORD),
        ("affinity", c.c_size_t), ("priority", t.DWORD), ("schedule", t.DWORD),
    ]

class Limits(c.Structure):
    _fields_ = [("basic", Basic), ("io", c.c_ulonglong * 6), ("memory", c.c_size_t * 4)]

class Accounting(c.Structure):
    _fields_ = [("time", c.c_longlong * 4), ("faults", t.DWORD), ("total", t.DWORD),
                ("active", t.DWORD), ("terminated", t.DWORD)]

def checked(ok):
    if not ok:
        raise c.WinError(c.get_last_error())

def launch(exe, profile, command, slots, check):
    env = {k: os.environ[k] for k in ("SystemRoot", "SystemDrive", "COMSPEC", "WINDIR") if k in os.environ}
    for k in ("HOME", "USERPROFILE", "APPDATA", "LOCALAPPDATA", "TEMP", "TMP",
              "XDG_CONFIG_HOME", "XDG_DATA_HOME", "XDG_STATE_HOME", "XDG_CACHE_HOME"):
        env[k] = profile
    for k in ("AUTOUPDATE", "DEFAULT_PLUGINS", "MODELS_FETCH", "PROJECT_CONFIG"):
        env["OPENCODE_DISABLE_" + k] = "true"
    job = kernel.CreateJobObjectW(None, None)
    checked(job)
    process = None
    answer = None
    pids = []
    try:
        limits = Limits()
        limits.basic.flags = 0x2008
        limits.basic.processes = slots
        checked(kernel.SetInformationJobObject(job, 9, c.byref(limits), c.sizeof(limits)))
        process = subprocess.Popen([exe, *command], cwd=profile, env=env, stdin=subprocess.PIPE,
                                   stdout=subprocess.PIPE, stderr=subprocess.DEVNULL, text=True,
                                   encoding="utf-8", creationflags=subprocess.CREATE_NO_WINDOW)
        checked(kernel.AssignProcessToJobObject(job, int(process._handle)))
        lines = queue.Queue()
        threading.Thread(target=lambda: [lines.put(line) for line in process.stdout], daemon=True).start()
        answer = check(process, lines)
        usage = Accounting()
        checked(kernel.QueryInformationJobObject(job, 1, c.byref(usage), c.sizeof(usage), None))
        class JobProcesses(c.Structure):
            _fields_ = [("assigned", t.DWORD), ("listed", t.DWORD), ("pids", c.c_size_t * 16)]
        members = JobProcesses()
        checked(kernel.QueryInformationJobObject(job, 3, c.byref(members), c.sizeof(members), None))
        pids = list(members.pids[:members.listed])
        print(command[0], slots, "member pids", pids, "root", process.pid, "ready", bool(answer))
    finally:
        checked(kernel.CloseHandle(job))
        if process:
            process.wait(timeout=8)
            process.stdin.close()
            process.stdout.close()
            print("job closed; process exited", process.returncode)
    kernel.OpenProcess.argtypes = [t.DWORD, t.BOOL, t.DWORD]
    kernel.OpenProcess.restype = t.HANDLE
    kernel.WaitForSingleObject.argtypes = [t.HANDLE, t.DWORD]
    kernel.WaitForSingleObject.restype = t.DWORD
    for pid in pids:
        handle = kernel.OpenProcess(0x100000, False, pid)
        if handle:
            try:
                assert kernel.WaitForSingleObject(handle, 8000) == 0, "Job member still running"
            finally:
                checked(kernel.CloseHandle(handle))
    assert all(pid > 0 for pid in pids)
    return answer

def serve(exe, profile):
    ready = launch(exe, profile, ["serve", "--hostname", "127.0.0.1", "--port", "0"], 1,
                   lambda proc, lines: lines.get(timeout=8).strip().split()[-1])
    port = urlsplit(ready).port
    assert port
    with socket.socket() as sock:
        sock.settimeout(1)
        assert sock.connect_ex(("127.0.0.1", port)) != 0
    print("port closed", port)

def acp(exe, profile, slots):
    params = {"protocolVersion":1,"clientCapabilities":{},"clientInfo":{"name":"aye-p0","version":"0.1.2"}}
    def init(process, lines):
        process.stdin.write(json.dumps({"jsonrpc":"2.0","id":1,"method":"initialize","params":params}) + "\n")
        process.stdin.flush()
        try:
            obj = json.loads(lines.get(timeout=6))
        except (queue.Empty, ValueError):
            return False
        print("ACP response", obj["result"]["agentInfo"] if "result" in obj else obj.get("error",{}).get("code"))
        return "result" in obj
    return launch(exe, profile, ["acp"], slots, init)

if __name__ == "__main__":
    exe = os.environ["AYE_P0_EXE"]
    with open(exe, "rb") as binary:
        assert file_digest(binary, "sha256").hexdigest() == (
            "0cdf1fac4df2697fee155a193063796b4c5fa95ab52afa68599c948c88f3482e"
        )
    folder = tempfile.mkdtemp(prefix="aye-p0-job-")
    try:
        serve(exe, folder)
        assert not acp(exe, folder, 1)
        assert acp(exe, folder, 2)
        assert not launch(exe, folder, ["serve", "--not-an-option"], 1,
                          lambda process, lines: (process.wait(timeout=8) == 0))
        print("intentional startup failure exited within the job")
    finally:
        for attempt in range(30):
            try:
                shutil.rmtree(folder)
                break
            except PermissionError:
                time.sleep(0.25)
        assert not Path(folder).exists(), folder
