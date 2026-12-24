//! Gives the parser an allocator of its own. The parser allocates every node of every tree, and the system's allocator
//! takes about a tenth of its time.

use std::ffi::c_void;
use std::process;

use libmimalloc_sys::{mi_calloc, mi_free, mi_malloc, mi_realloc};
use tree_sitter::{Allocator, set_allocator};

/// Lets the parser use mimalloc.
///
/// # Safety
///
/// Call this once, before every other call of the parser and before another thread starts.
pub unsafe fn use_parser_allocator() {
    let parser_allocator = Allocator {
        malloc: allocate,
        calloc: allocate_zeroed,
        realloc: reallocate,
        free: mi_free,
    };

    // SAFETY: the four functions share one allocator, and none returns null for a size above zero. the caller calls
    // this function first
    unsafe { set_allocator(Some(parser_allocator)) };
}

/// Allocates a block.
unsafe extern "C" fn allocate(byte_count: usize) -> *mut c_void {
    // SAFETY: the function takes any size
    let memory_block = unsafe { mi_malloc(byte_count) };
    stop_without_memory(memory_block, byte_count)
}

/// Allocates a block of zeros for a number of items.
unsafe extern "C" fn allocate_zeroed(item_count: usize, item_bytes: usize) -> *mut c_void {
    // SAFETY: the function takes any count and any size
    let memory_block = unsafe { mi_calloc(item_count, item_bytes) };
    stop_without_memory(memory_block, item_count)
}

/// Gives a block another size.
unsafe extern "C" fn reallocate(memory_block: *mut c_void, byte_count: usize) -> *mut c_void {
    // SAFETY: the parser passes null or a block that this allocator returned
    let moved_block = unsafe { mi_realloc(memory_block, byte_count) };
    stop_without_memory(moved_block, byte_count)
}

/// Returns a block, or stops the program if no memory is left. The parser uses a block without a check for null.
fn stop_without_memory(memory_block: *mut c_void, wanted_count: usize) -> *mut c_void {
    if memory_block.is_null() && wanted_count > 0 {
        process::abort();
    }
    memory_block
}
