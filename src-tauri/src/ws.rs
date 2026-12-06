//! Minimal WebSocket (RFC 6455) support on top of std::net. Std-only on purpose:
//! no extra crates, tiny binary, and it only needs to handle local control traffic.

use std::io::{self, Read, Write};

const GUID: &str = "258EAFA5-E914-47DA-95CA-C5AB0DC85B11";
pub const MAX_PAYLOAD: u64 = 1024 * 1024;

/// Something to write to a client socket.
pub enum Out {
    Text(String),
    Pong(Vec<u8>),
    Close,
}

pub enum Frame {
    Text(String),
    Ping(Vec<u8>),
    Close,
    Other,
}

/// Value for the `Sec-WebSocket-Accept` header.
pub fn accept_key(client_key: &str) -> String {
    let mut data = client_key.trim().as_bytes().to_vec();
    data.extend_from_slice(GUID.as_bytes());
    base64(&sha1(&data))
}

pub fn encode(out: &Out) -> Vec<u8> {
    let (opcode, payload): (u8, &[u8]) = match out {
        Out::Text(s) => (0x1, s.as_bytes()),
        Out::Pong(p) => (0xA, p.as_slice()),
        Out::Close => (0x8, &[0x03, 0xE8]),
    };
    let len = payload.len();
    let mut buf = Vec::with_capacity(len + 10);
    buf.push(0x80 | opcode);
    if len < 126 {
        buf.push(len as u8);
    } else if len < 65536 {
        buf.push(126);
        buf.extend_from_slice(&(len as u16).to_be_bytes());
    } else {
        buf.push(127);
        buf.extend_from_slice(&(len as u64).to_be_bytes());
    }
    buf.extend_from_slice(payload);
    buf
}

/// Reads one complete message (joining fragments). Client frames must be masked.
pub fn read_message<R: Read>(r: &mut R) -> io::Result<Frame> {
    let mut message: Vec<u8> = Vec::new();
    let mut message_opcode = 0u8;
    loop {
        let mut head = [0u8; 2];
        r.read_exact(&mut head)?;
        let fin = head[0] & 0x80 != 0;
        let opcode = head[0] & 0x0F;
        if head[1] & 0x80 == 0 {
            return Err(io::Error::new(io::ErrorKind::InvalidData, "unmasked client frame"));
        }
        let mut len = (head[1] & 0x7F) as u64;
        if len == 126 {
            let mut b = [0u8; 2];
            r.read_exact(&mut b)?;
            len = u16::from_be_bytes(b) as u64;
        } else if len == 127 {
            let mut b = [0u8; 8];
            r.read_exact(&mut b)?;
            len = u64::from_be_bytes(b);
        }
        if len > MAX_PAYLOAD || message.len() as u64 + len > MAX_PAYLOAD {
            return Err(io::Error::new(io::ErrorKind::InvalidData, "message too large"));
        }
        let mut mask = [0u8; 4];
        r.read_exact(&mut mask)?;
        let mut payload = vec![0u8; len as usize];
        r.read_exact(&mut payload)?;
        for (i, b) in payload.iter_mut().enumerate() {
            *b ^= mask[i & 3];
        }
        match opcode {
            0x8 => return Ok(Frame::Close),
            0x9 => return Ok(Frame::Ping(payload)),
            0xA => continue, // pong
            0x0 | 0x1 | 0x2 => {
                if opcode != 0 {
                    message_opcode = opcode;
                }
                message.extend_from_slice(&payload);
                if fin {
                    return Ok(if message_opcode == 0x1 || message_opcode == 0x2 {
                        Frame::Text(String::from_utf8_lossy(&message).into_owned())
                    } else {
                        Frame::Other
                    });
                }
            }
            _ => return Ok(Frame::Other),
        }
    }
}

pub fn write_out<W: Write>(w: &mut W, out: &Out) -> io::Result<()> {
    w.write_all(&encode(out))?;
    w.flush()
}

// ---- SHA-1 + base64 (only used for the handshake) ----

pub fn sha1(data: &[u8]) -> [u8; 20] {
    let mut h: [u32; 5] = [0x67452301, 0xEFCDAB89, 0x98BADCFE, 0x10325476, 0xC3D2E1F0];
    let mut msg = data.to_vec();
    let bit_len = (data.len() as u64).wrapping_mul(8);
    msg.push(0x80);
    while msg.len() % 64 != 56 {
        msg.push(0);
    }
    msg.extend_from_slice(&bit_len.to_be_bytes());
    for chunk in msg.chunks(64) {
        let mut w = [0u32; 80];
        for i in 0..16 {
            w[i] = u32::from_be_bytes([chunk[i * 4], chunk[i * 4 + 1], chunk[i * 4 + 2], chunk[i * 4 + 3]]);
        }
        for i in 16..80 {
            w[i] = (w[i - 3] ^ w[i - 8] ^ w[i - 14] ^ w[i - 16]).rotate_left(1);
        }
        let (mut a, mut b, mut c, mut d, mut e) = (h[0], h[1], h[2], h[3], h[4]);
        for (i, wi) in w.iter().enumerate() {
            let (f, k) = match i {
                0..=19 => ((b & c) | (!b & d), 0x5A827999),
                20..=39 => (b ^ c ^ d, 0x6ED9EBA1),
                40..=59 => ((b & c) | (b & d) | (c & d), 0x8F1BBCDC),
                _ => (b ^ c ^ d, 0xCA62C1D6),
            };
            let t = a.rotate_left(5).wrapping_add(f).wrapping_add(e).wrapping_add(k).wrapping_add(*wi);
            e = d;
            d = c;
            c = b.rotate_left(30);
            b = a;
            a = t;
        }
        h[0] = h[0].wrapping_add(a);
        h[1] = h[1].wrapping_add(b);
        h[2] = h[2].wrapping_add(c);
        h[3] = h[3].wrapping_add(d);
        h[4] = h[4].wrapping_add(e);
    }
    let mut out = [0u8; 20];
    for (i, v) in h.iter().enumerate() {
        out[i * 4..i * 4 + 4].copy_from_slice(&v.to_be_bytes());
    }
    out
}

pub fn base64(data: &[u8]) -> String {
    const T: &[u8; 64] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
    let mut s = String::with_capacity((data.len() + 2) / 3 * 4);
    for c in data.chunks(3) {
        let n = (c[0] as u32) << 16 | (*c.get(1).unwrap_or(&0) as u32) << 8 | *c.get(2).unwrap_or(&0) as u32;
        s.push(T[(n >> 18) as usize & 63] as char);
        s.push(T[(n >> 12) as usize & 63] as char);
        s.push(if c.len() > 1 { T[(n >> 6) as usize & 63] as char } else { '=' });
        s.push(if c.len() > 2 { T[n as usize & 63] as char } else { '=' });
    }
    s
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn rfc6455_example_key() {
        assert_eq!(accept_key("dGhlIHNhbXBsZSBub25jZQ=="), "s3pPLMBiTxaQ9kYGzzhZRbK+xOo=");
    }

    #[test]
    fn reads_masked_fragmented_text() {
        let mask = [1u8, 2, 3, 4];
        let mut wire = Vec::new();
        for (op, fin, part) in [(0x1u8, false, &b"hel"[..]), (0x0, true, &b"lo"[..])] {
            wire.push(if fin { 0x80 } else { 0 } | op);
            wire.push(0x80 | part.len() as u8);
            wire.extend_from_slice(&mask);
            wire.extend(part.iter().enumerate().map(|(i, b)| b ^ mask[i & 3]));
        }
        match read_message(&mut &wire[..]).unwrap() {
            Frame::Text(t) => assert_eq!(t, "hello"),
            _ => panic!("expected text"),
        }
    }
}
