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

fn dpapi(input: &[u8], origin: &str, protect: bool) -> Option<Vec<u8>> {
    let context = format!("aye/session/v1/{origin}");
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
        let bytes = std::slice::from_raw_parts(output.pbData, output.cbData as usize).to_vec();
        let _ = LocalFree(Some(HLOCAL(output.pbData.cast())));
        Some(bytes)
    }
}

pub(super) fn protect(token: &str, origin: &str) -> Option<Vec<u8>> {
    dpapi(token.as_bytes(), origin, true)
}

pub(super) fn unprotect(bytes: &[u8], origin: &str) -> Option<String> {
    if bytes.is_empty() || bytes.len() > 4096 {
        return None;
    }
    String::from_utf8(dpapi(bytes, origin, false)?).ok()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn credentials_are_bound_to_the_service() {
        let origin = "https://aye.example.org";
        let token = "a".repeat(43);
        let sealed = protect(&token, origin).unwrap();
        assert_ne!(sealed, token.as_bytes());
        assert_eq!(unprotect(&sealed, origin), Some(token));
        assert_eq!(unprotect(&sealed, "https://aye.example.org:8443"), None);
        assert_eq!(unprotect(&sealed[..16], origin), None);
        assert_eq!(unprotect(&[], origin), None);
    }
}
