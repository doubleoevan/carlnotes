//! Ends the process at its time or memory limit and measures its own resident memory.

use std::process;
use std::thread;
use std::time::{Duration, Instant};

use crate::read_request::ReadLimits;

/// Ends a read whose request was refused.
pub const INVALID_REQUEST_EXIT_CODE: i32 = 2;

/// Ends a read past its time limit.
pub const TIME_LIMIT_EXIT_CODE: i32 = 3;

/// Ends a read past its memory limit.
pub const MEMORY_LIMIT_EXIT_CODE: i32 = 4;

/// Sets how often the watchdog reads the clock and the memory.
const CHECK_INTERVAL: Duration = Duration::from_millis(10);

/// Starts the thread that ends the process once the read passes a limit.
pub fn start_watchdog(read_limits: ReadLimits) -> std::io::Result<()> {
    let time_limit = Duration::from_millis(read_limits.time_ms);
    let started_at = Instant::now();
    thread::Builder::new().name("read-limits".into()).spawn(move || {
        loop {
            // check the memory first. a read near its time limit and its memory limit usually ran out of memory
            if read_peak_resident_bytes() > read_limits.memory_bytes {
                process::exit(MEMORY_LIMIT_EXIT_CODE);
            }

            // check the time. the sleep never runs past the time limit
            let elapsed_time = started_at.elapsed();
            if elapsed_time >= time_limit {
                process::exit(TIME_LIMIT_EXIT_CODE);
            }

            // sleep until the next check
            thread::sleep(CHECK_INTERVAL.min(time_limit - elapsed_time));
        }
    })?;
    Ok(())
}

/// Reads the highest resident memory that this process has reached, or zero if the system does not say.
#[cfg(target_os = "linux")]
pub fn read_peak_resident_bytes() -> u64 {
    // read this program's own peak from the status file. getrusage starts at the peak of the parent process
    let process_status = std::fs::read_to_string("/proc/self/status").unwrap_or_default();
    let peak_kibibytes = process_status
        .lines()
        .find_map(|status_line| status_line.strip_prefix("VmHWM:"))
        .and_then(|peak_text| peak_text.split_whitespace().next())
        .and_then(|peak_number| peak_number.parse::<u64>().ok());
    peak_kibibytes.unwrap_or_default() * 1024
}

/// Reads the highest resident memory that this process has reached, or zero if the system does not say.
#[cfg(target_os = "macos")]
pub fn read_peak_resident_bytes() -> u64 {
    let mut resource_usage = std::mem::MaybeUninit::<libc::rusage>::zeroed();
    // SAFETY: the pointer is valid for one rusage, and every bit pattern of its integers is a value, so the zeroed
    // structure is initialized even if the call fails
    let resource_usage = unsafe {
        libc::getrusage(libc::RUSAGE_SELF, resource_usage.as_mut_ptr());
        resource_usage.assume_init()
    };
    u64::try_from(resource_usage.ru_maxrss).unwrap_or_default()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn measures_memory_the_process_holds() {
        let allocated_bytes = vec![1_u8; 32 * 1024 * 1024];
        assert!(read_peak_resident_bytes() > allocated_bytes.len() as u64);
    }
}
