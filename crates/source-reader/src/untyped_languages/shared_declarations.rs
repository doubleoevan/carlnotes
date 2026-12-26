//! Shares what a language keeps from its files beside the link index.

use std::cell::{Ref, RefCell, RefMut};
use std::sync::Arc;

/// Holds the declarations of a language. The first thread fills them, and then every thread of the link reads them.
#[derive(Debug, Default)]
pub struct SharedDeclarations<Declarations>(RefCell<Arc<Declarations>>);

impl<Declarations: Clone> SharedDeclarations<Declarations> {
    /// Returns the declarations to read them.
    pub fn borrow(&self) -> Ref<'_, Declarations> {
        Ref::map(self.0.borrow(), AsRef::as_ref)
    }

    /// Returns the declarations to change them. No other thread has them before the last change, so nothing is copied.
    pub fn borrow_mut(&self) -> RefMut<'_, Declarations> {
        RefMut::map(self.0.borrow_mut(), Arc::make_mut)
    }

    /// Returns the same declarations for another thread.
    pub fn share_declarations(&self) -> Self {
        Self(RefCell::new(Arc::clone(&self.0.borrow())))
    }
}
