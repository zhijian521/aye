use windows::Win32::{
    Foundation::{LocalFree, HLOCAL},
    Security::Cryptography::{
        CryptProtectData, CryptUnprotectData, CRYPTPROTECT_UI_FORBIDDEN, CRYPT_INTEGER_BLOB,
    },
};

fn blob(bytes: &[u8]) -> CRYPT_INTEGER_BLOB {
    CRYPT_INTEGER_BLOB {
        cbData: bytes.len() as u32,
        pbData: bytes.as_ptr().cast_mut(),
    }
}

pub(crate) fn dpapi(input: &[u8], context: &str, protect: bool) -> Option<Vec<u8>> {
    let input = blob(input);
    let entropy = blob(context.as_bytes());
    let mut output = CRYPT_INTEGER_BLOB::default();
    // DPAPI only reads the two borrowed blobs. Its output must be freed with LocalFree.
    unsafe {
        if protect {
            CryptProtectData(
                &input,
                None,
                Some(&entropy),
                None,
                None,
                CRYPTPROTECT_UI_FORBIDDEN,
                &mut output,
            )
        } else {
            CryptUnprotectData(
                &input,
                None,
                Some(&entropy),
                None,
                None,
                CRYPTPROTECT_UI_FORBIDDEN,
                &mut output,
            )
        }
        .ok()?;
        if output.pbData.is_null() {
            return None;
        }
        let buffer = std::slice::from_raw_parts_mut(output.pbData, output.cbData as usize);
        let bytes = buffer.to_vec();
        zeroize::Zeroize::zeroize(buffer);
        let _ = LocalFree(Some(HLOCAL(output.pbData.cast())));
        Some(bytes)
    }
}
