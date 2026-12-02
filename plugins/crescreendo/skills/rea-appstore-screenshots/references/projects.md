# Document and project contract

Use the canonical DesignDocument schema returned by `get_capabilities`. Do not create a
porting-only format. A draft and a saved project share the same document ID, resources,
locale variants and revision contract.

Resource IDs identify declared images, font files or device models. Upload exact files
and verify finalization; persist stable IDs rather than local paths, blob URLs or signed
transport URLs. Keep source captures immutable and ordered. `screenshots` provides the
ordered screen bindings used by the document. Do not overwrite unrelated resources that
happen to share a filename.

Use the latest server revision and document hash for every edit. A stale revision is a
conflict, never permission to overwrite. Retain source/asset provenance and actual render
comparison records in the working directory; a schema check is not visual approval.

Call `complete_reconstruction` once when the reconstruction phase ends, before opening
the result for adaptation. It records the complete design and referenced file contents,
including language documents, and original captures. It does not confirm the result for
the user, change AI editing access, grant quality approval or publish anything, and it
cannot be reset after later edits.

Only the user chooses **Save to project** in the editor. Saving promotes the same document
rather than copying it or replacing another project.
