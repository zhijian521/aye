use super::{Error, Request, Result};
use base64::{engine::general_purpose::STANDARD, Engine as _};
use image::{ImageFormat, ImageReader};
use serde::Deserialize;
use serde_json::{json, Value};
use std::io::Cursor;

#[derive(Clone, Deserialize, serde::Serialize)]
#[serde(tag = "kind", rename_all = "camelCase", deny_unknown_fields)]
pub(crate) enum Attachment {
    Text { name: String, data: String },
    Image { name: String, data: String },
}

impl Request {
    pub(super) fn has_images(&self) -> bool {
        self.attachments
            .iter()
            .any(|item| matches!(item, Attachment::Image { .. }))
    }
}

fn check_image(url: &str) -> Result<()> {
    let (format, encoded) = if let Some(data) = url.strip_prefix("data:image/png;base64,") {
        (ImageFormat::Png, data)
    } else if let Some(data) = url.strip_prefix("data:image/jpeg;base64,") {
        (ImageFormat::Jpeg, data)
    } else {
        return Err(Error::InvalidAttachment);
    };
    if encoded.len() > 1_398_104 {
        return Err(Error::InvalidAttachment);
    }
    let bytes = STANDARD
        .decode(encoded)
        .map_err(|_| Error::InvalidAttachment)?;
    if bytes.len() > 1024 * 1024 {
        return Err(Error::InvalidAttachment);
    }
    let (width, height) = ImageReader::with_format(Cursor::new(&bytes), format)
        .into_dimensions()
        .map_err(|_| Error::InvalidAttachment)?;
    if u64::from(width) * u64::from(height) > 4_194_304 {
        return Err(Error::InvalidAttachment);
    }
    image::load_from_memory_with_format(&bytes, format).map_err(|_| Error::InvalidAttachment)?;
    Ok(())
}

pub(crate) fn validate(files: &[Attachment]) -> Result<()> {
    if files.len() > 4 {
        return Err(Error::InvalidAttachment);
    }
    for file in files {
        let name = match file {
            Attachment::Text { name, data } => {
                if data.is_empty() || data.len() > 65536 || data.contains('\0') {
                    return Err(Error::InvalidAttachment);
                }
                name
            }
            Attachment::Image { name, data } => {
                check_image(data)?;
                name
            }
        };
        if name.trim().is_empty()
            || name.encode_utf16().count() > 180
            || name.contains(['/', '\\', ':'])
            || name.contains(char::is_control)
        {
            return Err(Error::InvalidAttachment);
        }
    }
    Ok(())
}

pub(super) fn input(text: &str, files: &[Attachment]) -> Vec<Value> {
    let mut input = vec![json!({"type":"text","text":text})];
    for file in files {
        match file {
            Attachment::Text { name, data } => {
                input.push(json!({"type":"text","text":format!("\n\n[{name}]\n{data}")}))
            }
            Attachment::Image { name, data } => {
                input.push(json!({"type":"text","text":format!("\n\n[{name}]")}));
                input.push(json!({"type":"image","url":data}));
            }
        }
    }
    input
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_inline_validated_attachments_are_accepted() {
        for url in [
            "file:///local",
            "https://example.org",
            "data:image/png;base64,YQ==",
        ] {
            assert_eq!(check_image(url), Err(Error::InvalidAttachment));
        }
        let file = |name: &str, data: &str| Attachment::Text {
            name: name.into(),
            data: data.into(),
        };
        assert!(validate(&[file("hello.md", "内容")]).is_ok());
        assert!(validate(&[file("../hello.md", "text")]).is_err());
        assert!(validate(&[file("hello.md", &"a".repeat(65537))]).is_err());
        assert!(validate(&(0..5).map(|_| file("a", "b")).collect::<Vec<_>>()).is_err());
    }
}
