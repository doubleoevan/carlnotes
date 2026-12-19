//! Reads the snapshot stream. Each file is a path length, a path, a content length and the file's content.

use std::fs::File;
use std::io::{self, Read};
use std::os::fd::{BorrowedFd, OwnedFd};
use std::os::unix::net::UnixStream;

use thiserror::Error;

/// Counts the bytes of a length.
const LENGTH_BYTES: u32 = 4;

/// Limits one path's bytes. No repository host exceeds this limit.
const MAXIMUM_PATH_BYTES: u32 = 64 * 1024;

/// Limits one file's bytes.
const MAXIMUM_CONTENT_BYTES: u32 = 64 * 1024 * 1024;

/// Opens an inherited descriptor so that each read waits for the writer, even if the descriptor was non-blocking.
pub fn open_blocking_input(descriptor: BorrowedFd<'_>) -> io::Result<File> {
    // make the descriptor blocking. the call works on a pipe and on a file as well as on a socket
    let unix_stream = UnixStream::from(descriptor.try_clone_to_owned()?);
    unix_stream.set_nonblocking(false)?;
    Ok(File::from(OwnedFd::from(unix_stream)))
}

/// Holds one file as the stream delivered it.
#[derive(Debug, Eq, PartialEq)]
pub enum SnapshotFrame {
    /// Holds a whole file.
    File(SnapshotFile),
    /// Names the file that a truncated stream ends inside.
    Truncated {
        /// Holds the file's repository path.
        path: String,
    },
}

/// Holds a whole file of the stream.
#[derive(Debug, Eq, PartialEq)]
pub struct SnapshotFile {
    /// Holds the file's repository path.
    pub path: String,
    /// Holds the file's bytes.
    pub content: Vec<u8>,
}

/// Says why a stream cannot be read further.
#[derive(Debug, Error)]
pub enum SnapshotStreamError {
    /// Reports a failed read of the stream itself.
    #[error("the snapshot stream failed: {0}")]
    Read(#[from] io::Error),
    /// Reports a frame that no writer produces.
    #[error("the snapshot stream holds an invalid frame")]
    InvalidFrame,
    /// Reports a stream that ends inside a path. Such a stream leaves no file to name.
    #[error("the snapshot stream ends inside a path")]
    TruncatedPath,
}

/// Reads frames front to back one at a time.
pub struct SnapshotStream<Input: Read> {
    /// Holds the stream.
    snapshot_input: Input,
    /// Remembers that the stream ended.
    is_finished: bool,
}

impl<Input: Read> SnapshotStream<Input> {
    /// Starts at the front of a stream.
    pub fn new(snapshot_input: Input) -> Self {
        Self {
            snapshot_input,
            is_finished: false,
        }
    }

    /// Reads the next frame, or nothing at the end of the stream.
    fn read_frame(&mut self) -> Result<Option<SnapshotFrame>, SnapshotStreamError> {
        // read the path's length. the stream ends cleanly only before a frame's first byte
        let path_length_bytes = self.read_bytes(LENGTH_BYTES)?;
        if path_length_bytes.is_empty() {
            return Ok(None);
        }
        let path_length = to_length(&path_length_bytes).ok_or(SnapshotStreamError::TruncatedPath)?;
        if path_length == 0 || path_length > MAXIMUM_PATH_BYTES {
            return Err(SnapshotStreamError::InvalidFrame);
        }

        // read the path. the path is text or the stream is not a snapshot
        let path_bytes = self.read_bytes(path_length)?;
        if path_bytes.len() != path_length as usize {
            return Err(SnapshotStreamError::TruncatedPath);
        }
        let path = String::from_utf8(path_bytes).map_err(|_| SnapshotStreamError::InvalidFrame)?;

        // read the content's length or name the path alone if the stream ends early
        let Some(content_length) = to_length(&self.read_bytes(LENGTH_BYTES)?) else {
            return Ok(Some(SnapshotFrame::Truncated { path }));
        };
        if content_length > MAXIMUM_CONTENT_BYTES {
            return Err(SnapshotStreamError::InvalidFrame);
        }

        // return the whole file, or its path alone if the content is short
        let content = self.read_bytes(content_length)?;
        Ok(Some(if content.len() == content_length as usize {
            SnapshotFrame::File(SnapshotFile { path, content })
        } else {
            SnapshotFrame::Truncated { path }
        }))
    }

    /// Reads the given number of bytes, or fewer if the stream ends first.
    fn read_bytes(&mut self, byte_count: u32) -> Result<Vec<u8>, SnapshotStreamError> {
        // grow the buffer with the bytes that arrive. a false length reserves no memory
        let mut frame_bytes = Vec::new();
        (&mut self.snapshot_input)
            .take(u64::from(byte_count))
            .read_to_end(&mut frame_bytes)?;
        Ok(frame_bytes)
    }
}

impl<Input: Read> Iterator for SnapshotStream<Input> {
    type Item = Result<SnapshotFrame, SnapshotStreamError>;

    fn next(&mut self) -> Option<Self::Item> {
        if self.is_finished {
            return None;
        }

        // read the next frame. nothing follows the end, an error or a truncated stream
        let snapshot_frame = self.read_frame().transpose();
        self.is_finished = !matches!(snapshot_frame, Some(Ok(SnapshotFrame::File(_))));
        snapshot_frame
    }
}

/// Returns the length that four whole bytes hold, or nothing for fewer.
fn to_length(length_bytes: &[u8]) -> Option<u32> {
    length_bytes.try_into().ok().map(u32::from_be_bytes)
}

/// Writes one file as a frame.
pub fn to_snapshot_frame(path: &str, content: &str) -> Vec<u8> {
    let mut frame_bytes = Vec::with_capacity(path.len() + content.len() + 8);
    for frame_part in [path, content] {
        frame_bytes.extend_from_slice(&u32::try_from(frame_part.len()).unwrap_or(u32::MAX).to_be_bytes());
        frame_bytes.extend_from_slice(frame_part.as_bytes());
    }
    frame_bytes
}

#[cfg(test)]
mod tests {
    use std::io::Write;
    use std::os::fd::AsFd;
    use std::thread;
    use std::time::Duration;

    use super::*;

    /// Reads every frame of a stream.
    fn read_frames(stream_bytes: &[u8]) -> Vec<Result<SnapshotFrame, SnapshotStreamError>> {
        SnapshotStream::new(stream_bytes).collect()
    }

    #[test]
    fn reads_files_in_order() {
        let stream_bytes = [to_snapshot_frame("index.ts", "é\n"), to_snapshot_frame("empty.ts", "")].concat();
        let snapshot_frames: Vec<_> = read_frames(&stream_bytes).into_iter().map(Result::unwrap).collect();
        assert_eq!(
            snapshot_frames,
            [
                SnapshotFrame::File(SnapshotFile {
                    path: "index.ts".into(),
                    content: "é\n".into()
                }),
                SnapshotFrame::File(SnapshotFile {
                    path: "empty.ts".into(),
                    content: Vec::new()
                }),
            ]
        );
    }

    #[test]
    fn names_the_file_a_truncated_stream_ends_in() {
        let stream_bytes = [
            to_snapshot_frame("index.ts", "first"),
            to_snapshot_frame("last.ts", "cut here"),
        ]
        .concat();
        let snapshot_frames = read_frames(&stream_bytes[..stream_bytes.len() - 3]);
        assert_eq!(snapshot_frames.len(), 2);
        assert_eq!(
            snapshot_frames.into_iter().nth(1).unwrap().unwrap(),
            SnapshotFrame::Truncated { path: "last.ts".into() }
        );
    }

    #[test]
    fn refuses_a_stream_that_ends_inside_a_path() {
        let first_frame = to_snapshot_frame("index.ts", "first");
        let stream_bytes = [first_frame.clone(), to_snapshot_frame("last.ts", "")].concat();

        // end the stream inside the second path's length and then inside the path itself
        for byte_count in [first_frame.len() + 2, first_frame.len() + 6] {
            let snapshot_frames = read_frames(&stream_bytes[..byte_count]);
            assert!(
                matches!(
                    snapshot_frames.as_slice(),
                    [Ok(SnapshotFrame::File(_)), Err(SnapshotStreamError::TruncatedPath)]
                ),
                "{byte_count}"
            );
        }
    }

    #[test]
    fn reads_an_inherited_socket_until_its_writer_closes() {
        let (reading_end, mut writing_end) = UnixStream::pair().unwrap();
        reading_end.set_nonblocking(true).unwrap();
        let writer_thread = thread::spawn(move || {
            thread::sleep(Duration::from_millis(20));
            writing_end.write_all(&to_snapshot_frame("index.ts", "late")).unwrap();
        });

        // check that the read waits for the late frame
        let snapshot_input = open_blocking_input(reading_end.as_fd()).unwrap();
        assert_eq!(SnapshotStream::new(snapshot_input).filter_map(Result::ok).count(), 1);
        writer_thread.join().unwrap();
    }

    #[test]
    fn refuses_a_length_no_writer_produces() {
        assert!(read_frames(&u32::MAX.to_be_bytes())[0].is_err());
    }
}
