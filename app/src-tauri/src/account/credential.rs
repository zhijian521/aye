use crate::dpapi::dpapi;

pub(super) fn protect(token: &str, origin: &str) -> Option<Vec<u8>> {
    dpapi(token.as_bytes(), &format!("aye/session/v1/{origin}"), true)
}

pub(super) fn unprotect(bytes: &[u8], origin: &str) -> Option<String> {
    if bytes.is_empty() || bytes.len() > 4096 {
        return None;
    }
    String::from_utf8(dpapi(bytes, &format!("aye/session/v1/{origin}"), false)?).ok()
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
