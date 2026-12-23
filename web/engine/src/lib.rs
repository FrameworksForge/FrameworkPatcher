//! Minimal C ABI over pulse-dex for browser use.
//! Framing for smali source lists: u32 count, then per item u32 len + UTF-8 bytes.
//! Every returned pointer is a leak: 4-byte LE length prefix followed by the payload.
//! Callers must free it with `free_out(ptr, 4 + len)`.

use std::alloc::{alloc, dealloc, Layout};

#[no_mangle]
pub extern "C" fn fp_alloc(len: usize) -> *mut u8 {
    unsafe { alloc(Layout::from_size_align(len, 8).unwrap()) }
}

#[no_mangle]
pub extern "C" fn fp_free(ptr: *mut u8, len: usize) {
    unsafe { dealloc(ptr, Layout::from_size_align(len, 8).unwrap()) }
}

#[no_mangle]
pub extern "C" fn free_out(ptr: *mut u8, len: usize) {
    unsafe {
        drop(Vec::from_raw_parts(ptr, len, len));
    }
}

fn leak_with_len(data: Vec<u8>) -> *mut u8 {
    let mut v = Vec::with_capacity(data.len() + 4);
    v.extend_from_slice(&(data.len() as u32).to_le_bytes());
    v.extend_from_slice(&data);
    let mut boxed = v.into_boxed_slice();
    let ptr = boxed.as_mut_ptr();
    std::mem::forget(boxed);
    ptr
}

fn read_u32(b: &[u8], o: usize) -> usize {
    u32::from_le_bytes(b[o..o + 4].try_into().unwrap()) as usize
}

fn read_frames(input: &[u8]) -> Vec<String> {
    let mut out = Vec::new();
    if input.len() < 4 {
        return out;
    }
    let count = read_u32(input, 0);
    let mut off = 4usize;
    for _ in 0..count {
        let len = read_u32(input, off);
        off += 4;
        out.push(String::from_utf8_lossy(&input[off..off + len]).into_owned());
        off += len;
    }
    out
}

fn write_frames(items: &[String]) -> Vec<u8> {
    let mut out = Vec::new();
    out.extend_from_slice(&(items.len() as u32).to_le_bytes());
    for s in items {
        out.extend_from_slice(&(s.len() as u32).to_le_bytes());
        out.extend_from_slice(s.as_bytes());
    }
    out
}

/// Disassemble one dex buffer into a framed list of smali sources. Null on failure.
#[no_mangle]
pub extern "C" fn dex_disassemble(ptr: *mut u8, len: usize) -> *mut u8 {
    let input = unsafe { std::slice::from_raw_parts(ptr, len) };
    match pulse_dex::DexFile::from_bytes(input).and_then(|dex| dex.disassemble()) {
        Ok(sources) => leak_with_len(write_frames(&sources)),
        Err(_) => std::ptr::null_mut(),
    }
}

/// Framed list of class descriptors in a dex (cheap: no method bodies parsed).
#[no_mangle]
pub extern "C" fn dex_classes(ptr: *mut u8, len: usize) -> *mut u8 {
    let input = unsafe { std::slice::from_raw_parts(ptr, len) };
    match pulse_dex::DexFile::index(input) {
        Ok(descriptors) => leak_with_len(write_frames(&descriptors)),
        Err(_) => std::ptr::null_mut(),
    }
}

/// Assemble a framed list of smali sources into one dex buffer. Null on failure.
#[no_mangle]
pub extern "C" fn dex_assemble(ptr: *mut u8, len: usize) -> *mut u8 {
    let input = unsafe { std::slice::from_raw_parts(ptr, len) };
    let frames = read_frames(input);
    let opts = pulse_dex::BuildOptions { version: None, strict: true };
    match opts.assemble(&frames) {
        Ok(dex) => leak_with_len(dex),
        Err(_) => std::ptr::null_mut(),
    }
}
