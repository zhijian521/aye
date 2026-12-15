use super::{Draft, Error, Result};
use base64::{engine::general_purpose::STANDARD, Engine as _};
use reqwest::{header, redirect, retry, Client, Url};
use serde_json::Value;
use std::time::{Duration, Instant};
use zeroize::Zeroizing;

fn network(error: reqwest::Error) -> Error {
    if error.is_timeout() {
        Error::Timeout
    } else {
        Error::Network
    }
}

fn client(timeout: Duration) -> Result<Client> {
    Client::builder()
        .use_native_tls()
        .no_proxy()
        .redirect(redirect::Policy::none())
        .retry(retry::never())
        .timeout(timeout)
        .build()
        .map_err(network)
}

async fn send(request: reqwest::RequestBuilder, key: &[u8]) -> Result<(u16, Value)> {
    let mut response = request
        .bearer_auth(std::str::from_utf8(key).map_err(|_| Error::InvalidKey)?)
        .header(header::ACCEPT, "application/json")
        .send()
        .await
        .map_err(network)?;
    let status = response.status().as_u16();
    match status {
        401 | 403 => return Err(Error::Authentication),
        429 => return Err(Error::RateLimited),
        300..=399 => return Err(Error::Redirect),
        500..=599 => return Err(Error::Unavailable),
        200 | 400 | 404 | 422 => (),
        _ => return Err(Error::Incompatible),
    }
    let mut bytes = Vec::new();
    while let Some(chunk) = response.chunk().await.map_err(network)? {
        if bytes.len() + chunk.len() > 128 * 1024 {
            return Err(Error::Incompatible);
        }
        bytes.extend_from_slice(&chunk);
    }
    let data: Value = serde_json::from_slice(&bytes).map_err(|_| Error::Incompatible)?;
    Ok((status, data))
}

// Return model IDs only. Ignore metadata and error bodies from third-party services.
pub(super) async fn models(draft: &Draft, key: Zeroizing<Vec<u8>>) -> Result<Vec<String>> {
    let request = client(Duration::from_secs(15))?.get(format!("{}/models", draft.base_url));
    let (status, data) = send(request, &key).await.map_err(|err| match err {
        Error::Incompatible => Error::ModelsUnavailable,
        other => other,
    })?;
    if status != 200 || !data["error"].is_null() {
        return Err(Error::ModelsUnavailable);
    }
    let secret = std::str::from_utf8(&key).map_err(|_| Error::InvalidKey)?;
    let mut ids: Vec<String> = data["data"]
        .as_array()
        .ok_or(Error::ModelsUnavailable)?
        .iter()
        .filter_map(|item| item["id"].as_str())
        .filter(|id| {
            !id.is_empty()
                && id.len() <= 160
                && !id.contains(secret)
                && id.bytes().all(|c| c.is_ascii_graphic())
        })
        .take(512)
        .map(str::to_owned)
        .collect();
    ids.sort();
    ids.dedup();
    if ids.is_empty() {
        return Err(Error::ModelsUnavailable);
    }
    Ok(ids)
}

pub(super) async fn test(draft: &Draft, key: Zeroizing<Vec<u8>>, timeout: Duration) -> Result<u64> {
    let url =
        Url::parse(&format!("{}/responses", draft.base_url)).map_err(|_| Error::InvalidUrl)?;
    let mut body = serde_json::json!({
        "model": draft.model, "input": "Reply with OK.", "max_output_tokens": 64,
        "store": false, "stream": false,
    });
    if let Some(effort) = &draft.effort {
        body["reasoning"] = serde_json::json!({"effort":effort});
    }
    let request = client(timeout)?
        .post(url)
        .header(header::CONTENT_TYPE, "application/json")
        .body(body.to_string());
    let started = Instant::now();
    let (status, data) = send(request, &key).await?;
    validate_response(status, &data)?;
    Ok(started.elapsed().as_millis() as u64)
}

pub(super) async fn test_image(draft: &Draft, key: Zeroizing<Vec<u8>>) -> Result<u64> {
    let colors = [
        ("red", [255u8, 0, 0]),
        ("green", [0, 255, 0]),
        ("blue", [0, 0, 255]),
        ("yellow", [255, 255, 0]),
    ];
    let (expected, rgb) = colors[uuid::Uuid::new_v4().as_bytes()[0] as usize % colors.len()];
    let sample = image::RgbImage::from_pixel(64, 64, image::Rgb(rgb));
    let mut bytes = std::io::Cursor::new(Vec::new());
    sample
        .write_to(&mut bytes, image::ImageFormat::Png)
        .map_err(|_| Error::Incompatible)?;
    let url = format!(
        "data:image/png;base64,{}",
        STANDARD.encode(bytes.into_inner())
    );
    let timeout = Duration::from_secs(20);
    let body = serde_json::json!({
        "model": draft.model, "stream":false, "store":false, "max_output_tokens":256,
        "input":[{"role":"user","content":[
            {"type":"input_text","text":"Name the solid color in the image. Reply with only one word: red, green, blue or yellow."},
            {"type":"input_image","image_url":url}
        ]}]
    });
    let request = client(timeout)?
        .post(format!("{}/responses", draft.base_url))
        .header(header::CONTENT_TYPE, "application/json")
        .body(body.to_string());
    let started = Instant::now();
    let (status, data) = send(request, &key).await?;
    validate_response(status, &data)?;
    let matched = data["output"].as_array().is_some_and(|items| {
        items.iter().any(|item| {
            item["type"] == "message"
                && item["role"] == "assistant"
                && item["content"].as_array().is_some_and(|parts| {
                    parts.iter().any(|part| {
                        part["type"] == "output_text"
                            && part["text"].as_str().is_some_and(|text| {
                                text.trim()
                                    .trim_end_matches('.')
                                    .eq_ignore_ascii_case(expected)
                            })
                    })
                })
        })
    });
    if !matched {
        return Err(Error::Incompatible);
    }
    Ok(started.elapsed().as_millis() as u64)
}

fn validate_response(status: u16, data: &Value) -> Result<()> {
    if status != 200 || !data["error"].is_null() {
        return Err(match data["error"]["code"].as_str() {
            Some(
                "model_not_found" | "invalid_model" | "model_not_supported" | "unsupported_model",
            ) => Error::ModelUnavailable,
            Some("invalid_api_key") => Error::Authentication,
            Some("rate_limit_exceeded" | "insufficient_quota") => Error::RateLimited,
            _ if data["error"]["param"] == "model" => Error::ModelUnavailable,
            _ => Error::Incompatible,
        });
    }
    if data["status"] == "incomplete" {
        return Err(Error::Incomplete);
    }
    let has_text = data["output"].as_array().is_some_and(|items| {
        items.iter().any(|item| {
            item["type"] == "message"
                && item["role"] == "assistant"
                && item["content"].as_array().is_some_and(|parts| {
                    parts.iter().any(|part| {
                        part["type"] == "output_text"
                            && part["text"].as_str().is_some_and(|s| !s.trim().is_empty())
                    })
                })
        })
    });
    if data["status"] != "completed" || !has_text {
        return Err(Error::Incompatible);
    }
    Ok(())
}
