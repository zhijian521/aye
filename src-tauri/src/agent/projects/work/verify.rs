use super::{CheckOutput, CheckResult};
use wasmi::{Config, Engine, Linker, Module, Store, StoreLimits, StoreLimitsBuilder};

pub(super) const MAX_MODULE: usize = 256 * 1024;

pub(super) fn wasm(module: &[u8], input: &[u8]) -> CheckResult {
    let result = execute(module, input);
    match result {
        Some((exit_code, output)) => CheckResult {
            exit_code,
            output: if exit_code == 0 {
                CheckOutput::Passed
            } else {
                CheckOutput::TestFailed
            },
            detail: output,
        },
        None => CheckResult {
            exit_code: 2,
            output: CheckOutput::InvalidModule,
            detail: None,
        },
    }
}

fn execute(bytes: &[u8], input: &[u8]) -> Option<(i32, Option<String>)> {
    if !bytes.starts_with(b"\0asm") || bytes.len() > MAX_MODULE {
        return None;
    }
    let mut config = Config::default();
    config.consume_fuel(true);
    let engine = Engine::new(&config);
    let module = Module::new(&engine, bytes).ok()?;
    if module.imports().next().is_some() {
        return None;
    }
    let limits = StoreLimitsBuilder::new()
        .instances(1)
        .memories(1)
        .tables(1)
        .table_elements(4096)
        .memory_size(4 * 1024 * 1024)
        .trap_on_grow_failure(true)
        .build();
    let mut store = Store::new(&engine, limits);
    store.limiter(|limit| limit);
    store.set_fuel(5_000_000).ok()?;
    let instance = Linker::<StoreLimits>::new(&engine)
        .instantiate_and_start(&mut store, &module)
        .ok()?;
    let memory = instance.get_memory(&store, "memory")?;
    let allocate = instance
        .get_typed_func::<i32, i32>(&store, "aye_alloc")
        .ok()?;
    let check = instance
        .get_typed_func::<(i32, i32), i32>(&store, "aye_check")
        .ok()?;
    let length = i32::try_from(input.len()).ok()?;
    let offset = allocate.call(&mut store, length).ok()?;
    memory
        .write(&mut store, usize::try_from(offset).ok()?, input)
        .ok()?;
    let exit_code = check.call(&mut store, (offset, length)).ok()?;
    let output = (|| {
        let output = instance
            .get_typed_func::<(), i64>(&store, "aye_output")
            .ok()?;
        let span = output.call(&mut store, ()).ok()? as u64;
        let offset = (span >> 32) as usize;
        let length = (span & u32::MAX as u64) as usize;
        if length > 4096 {
            return None;
        }
        let mut data = vec![0; length];
        memory.read(&store, offset, &mut data).ok()?;
        String::from_utf8(data).ok()
    })();
    Some((exit_code, output))
}
