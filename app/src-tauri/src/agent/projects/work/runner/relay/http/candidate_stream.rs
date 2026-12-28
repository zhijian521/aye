use super::*;
use std::collections::HashSet;

const MAX_EVENT: usize = 512 * 1024;

/// Keep complete provider SSE events behind the relay. The candidate must never
/// see a function call for a tool removed from the request.
pub(super) struct CandidateStream {
    names: HashSet<String>,
    pending: Vec<u8>,
    line: usize,
    scanned: usize,
}

fn invalid() -> io::Error {
    io::Error::other("invalid candidate model stream")
}

impl CandidateStream {
    pub(super) fn from_request(body: &Value) -> Self {
        let names = body["tools"]
            .as_array()
            .into_iter()
            .flatten()
            .filter_map(|tool| tool["name"].as_str().map(str::to_owned))
            .collect();
        Self {
            names,
            pending: Vec::new(),
            line: 0,
            scanned: 0,
        }
    }

    fn validate_item(&self, item: &Value) -> io::Result<()> {
        match item["type"].as_str() {
            Some("message" | "reasoning") => Ok(()),
            Some("function_call")
                if item["name"]
                    .as_str()
                    .is_some_and(|name| self.names.contains(name)) =>
            {
                Ok(())
            }
            _ => Err(invalid()),
        }
    }

    fn validate(&self, frame: &[u8]) -> io::Result<()> {
        if frame.len() > MAX_EVENT
            || frame.starts_with(b"\xef\xbb\xbf")
            || frame
                .iter()
                .enumerate()
                .any(|(i, &byte)| byte == b'\r' && frame.get(i + 1) != Some(&b'\n'))
        {
            return Err(invalid());
        }
        let frame = std::str::from_utf8(frame).map_err(|_| invalid())?;
        let data = frame
            .lines()
            .filter_map(|line| line.strip_prefix("data:"))
            .map(|line| line.strip_prefix(' ').unwrap_or(line))
            .collect::<Vec<_>>()
            .join("\n");
        if data.is_empty() || data == "[DONE]" {
            return Ok(());
        }
        let event: Value = serde_json::from_str(&data).map_err(|_| invalid())?;
        let kind = event["type"].as_str().ok_or_else(invalid)?;
        if kind.starts_with("response.output_item.") {
            self.validate_item(&event["item"])?;
        }
        if let Some(output) = event["response"]["output"].as_array() {
            for item in output {
                self.validate_item(item)?;
            }
        }
        Ok(())
    }

    pub(super) fn push(&mut self, data: &[u8]) -> io::Result<Bytes> {
        self.pending.extend_from_slice(data);
        let mut complete = 0;
        while let Some(end) = self.pending[self.scanned..]
            .iter()
            .position(|&b| b == b'\n')
        {
            let end = self.scanned + end;
            let line = &self.pending[self.line..end];
            if line.is_empty() || line == b"\r" {
                self.validate(&self.pending[complete..=end])?;
                complete = end + 1;
            }
            self.line = end + 1;
            self.scanned = end + 1;
        }
        if self.pending.len() - complete > MAX_EVENT {
            return Err(invalid());
        }
        let output = Bytes::copy_from_slice(&self.pending[..complete]);
        self.pending.drain(..complete);
        self.line -= complete;
        self.scanned = self.pending.len();
        Ok(output)
    }

    pub(super) fn finish(self) -> io::Result<()> {
        if self.pending.is_empty() {
            Ok(())
        } else {
            Err(invalid())
        }
    }
}

#[test]
fn frames_hold_partial_calls_and_reject_unadvertised_tools() {
    let mut stream = CandidateStream::from_request(&json!({"tools":[{"name":"read"}]}));
    let header =
        b"data: {\"type\":\"response.output_item.added\",\"item\":{\"type\":\"function_call\",";
    assert!(stream.push(header).unwrap().is_empty());
    assert!(!stream
        .push(b"\"name\":\"read\"}}\r\n\r\n")
        .unwrap()
        .is_empty());
    assert!(stream.push(header).unwrap().is_empty());
    assert!(stream
        .push(b"\"name\":\"opencode_worktree_remove\"}}\n\n")
        .is_err());
    let mut stream = CandidateStream::from_request(&json!({}));
    assert!(stream.push(b"data: {\"type\":\"response.completed\",\"response\":{\"output\":[{\"type\":\"function_call\",\"name\":\"read\"}]}}\n\n").is_err());
    let mut stream = CandidateStream::from_request(&json!({}));
    assert!(stream
        .push(b": comment\rdata: {\"type\":\"response.created\"}\r\r\n\n")
        .is_err());
    let mut stream = CandidateStream::from_request(&json!({}));
    assert!(stream
        .push(b"\xef\xbb\xbfdata: {\"type\":\"response.created\"}\n\n")
        .is_err());
}
