//! Adapted from mh-toolbox-rs OCR2 worker client (see app/tools/chat-ocr/LICENSE).
use std::io::{self, BufReader, Read, Write};
use std::os::windows::process::CommandExt;
use std::path::Path;
use std::process::{Child, Command, Stdio};
use std::sync::{
    mpsc::{self, Receiver, Sender},
    Mutex,
};
use std::time::{Duration, Instant};

use crate::game_ocr::{Frame, TextLine};

const IDLE: Duration = Duration::from_secs(45);
static WORKER: Mutex<Option<(Worker, Instant)>> = Mutex::new(None);

pub fn recognize(dir: &Path, frame: Frame, scale: u32) -> io::Result<Vec<TextLine>> {
    let mut slot = WORKER
        .lock()
        .map_err(|_| io::Error::other("OCR worker lock poisoned"))?;
    if slot.is_none() {
        *slot = Some((Worker::open(dir)?, Instant::now()));
        std::thread::spawn(release_idle_worker);
    }
    let (worker, used) = slot.as_mut().expect("worker initialized");
    let result = worker.recognize(frame.bgra, frame.width, frame.height, scale);
    *used = Instant::now();
    if result.is_err() {
        *slot = None;
    }
    result
}

fn release_idle_worker() {
    let mut remaining = IDLE;
    loop {
        std::thread::sleep(remaining);
        let Ok(mut slot) = WORKER.lock() else { return };
        let Some((_, used)) = slot.as_ref() else {
            return;
        };
        remaining = IDLE.saturating_sub(used.elapsed());
        if remaining.is_zero() {
            *slot = None;
            return;
        }
    }
}

struct Patch {
    scale: u32,
    width: u32,
    height: u32,
    pixels: Vec<u8>,
}

struct Worker {
    child: Child,
    input: Sender<Patch>,
    output: Receiver<io::Result<Vec<TextLine>>>,
}

impl Worker {
    fn open(dir: &Path) -> io::Result<Self> {
        let mut child = Command::new(dir.join("chat-ocr.exe"))
            .current_dir(dir)
            .creation_flags(0x08000000)
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .stderr(Stdio::null())
            .spawn()?;
        let mut input = child.stdin.take().expect("已配置输入管道");
        let mut output = BufReader::new(child.stdout.take().expect("已配置输出管道"));
        let (tx, requests) = mpsc::channel::<Patch>();
        let (replies, rx) = mpsc::channel();
        let mut worker = Self {
            child,
            input: tx,
            output: rx,
        };
        std::thread::Builder::new()
            .name("chat-ocr-pipe".into())
            .spawn(move || {
                let exchange = || -> io::Result<()> {
                    let mut magic = [0; 4];
                    output.read_exact(&mut magic)?;
                    if &magic != b"OCR2" {
                        return Err(io::Error::other("识别器版本不匹配"));
                    }
                    let _ = replies.send(Ok(Vec::new()));
                    for patch in requests {
                        input.write_all(&patch.width.to_le_bytes())?;
                        input.write_all(&patch.height.to_le_bytes())?;
                        input.write_all(&patch.scale.to_le_bytes())?;
                        input.write_all(&patch.pixels)?;
                        input.flush()?;
                        let lines = read_lines(&mut output)?;
                        if replies.send(Ok(lines)).is_err() {
                            break;
                        }
                    }
                    Ok(())
                };
                if let Err(err) = exchange() {
                    let _ = replies.send(Err(err));
                }
            })?;
        worker.receive()?;
        Ok(worker)
    }

    fn receive(&mut self) -> io::Result<Vec<TextLine>> {
        self.output
            .recv_timeout(Duration::from_secs(8))
            .map_err(|_| io::Error::other("识别器超时或已退出"))?
    }

    fn recognize(
        &mut self,
        pixels: Vec<u8>,
        width: u32,
        height: u32,
        scale: u32,
    ) -> io::Result<Vec<TextLine>> {
        self.input
            .send(Patch {
                width,
                height,
                scale,
                pixels,
            })
            .map_err(|_| io::Error::other("识别器已退出"))?;
        self.receive()
    }
}

impl Drop for Worker {
    fn drop(&mut self) {
        // 同时解开可能阻塞在驱动／管道中的读写，快速重启监听时不共用 GPU 对象。
        let _ = self.child.kill();
        let _ = self.child.wait();
    }
}

fn word(input: &mut impl Read) -> io::Result<[u8; 4]> {
    let mut bytes = [0; 4];
    input.read_exact(&mut bytes)?;
    Ok(bytes)
}

fn read_lines(input: &mut impl Read) -> io::Result<Vec<TextLine>> {
    let mut lines: Vec<TextLine> = Vec::new();
    loop {
        let size = u32::from_le_bytes(word(input)?) as usize;
        if size == 0 {
            lines.sort_by_key(|line| (line.y, line.x));
            return Ok(lines);
        }
        if size > 16384 || lines.len() >= 4096 {
            return Err(io::Error::other("识别器返回的数据过大"));
        }
        let x = i32::from_le_bytes(word(input)?);
        let y = i32::from_le_bytes(word(input)?);
        let width = i32::from_le_bytes(word(input)?);
        let height = i32::from_le_bytes(word(input)?);
        let score = f32::from_le_bytes(word(input)?);
        let mut bytes = vec![0; size];
        input.read_exact(&mut bytes)?;
        let text = String::from_utf8(bytes).map_err(io::Error::other)?;
        if !text.trim().is_empty() {
            lines.push(TextLine {
                text,
                x,
                y,
                width,
                height,
                score,
            });
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn blank_frame_is_distinct_from_worker_failure() {
        assert!(read_lines(&mut &0u32.to_le_bytes()[..]).unwrap().is_empty());
        assert!(read_lines(&mut &[0, 0][..]).is_err());
        assert!(read_lines(&mut &u32::MAX.to_le_bytes()[..]).is_err());
    }
}
