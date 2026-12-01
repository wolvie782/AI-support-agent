# Troubleshooting

## Files not syncing

The desktop app shows a sync status icon in the menu bar or system tray. If it has been spinning for more than a few minutes, check these in order.

1. Confirm the workspace is not in read-only mode, which happens after a failed payment.
2. Check available disk space. Sync pauses below 1 GB free and reports `E_DISK_LOW`.
3. Check whether the file is open in another application that holds an exclusive lock. Office documents on Windows are the usual cause.
4. Confirm the file name does not contain characters your operating system rejects. Names containing `\ / : * ? " < > |` fail to sync to Windows clients.

Pausing and resuming sync from the app menu forces a fresh scan and resolves most stuck transfers.

## Common error codes

- `E_QUOTA_EXCEEDED` means the workspace is over its storage limit. Uploads stop; downloads and edits continue.
- `E_DISK_LOW` means less than 1 GB free on the local disk.
- `E_CONFLICT` means the same file changed in two places. Both versions are kept, with the second renamed to include the device name.
- `E_TOKEN_EXPIRED` means the session ended. Sign in again from the desktop app.
- `E_RATE_LIMITED` means too many API calls in a short window. Wait 60 seconds.
- `E_FILE_LOCKED` means another collaborator has the file checked out.

## Upload failures on large files

Single file uploads are capped at 15 GB on Team and Business, and 2 GB on Starter. Uploads above the cap fail immediately rather than part way through.

Browser uploads are less reliable above about 2 GB because the tab must stay open for the whole transfer. Use the desktop app for large files; it resumes automatically after a network interruption, where the browser does not.

## Shared links not working

A shared link stops working if the link expired, the password on it was changed, the file moved to a different workspace, or the person who created it lost access to the file. Links created by a deactivated member stop working when their seat is released.

Links are not affected by renaming the file or moving it within the same workspace.

## Slow performance

The most common cause of a slow workspace is a single folder containing more than 50,000 items. Splitting it into subfolders restores normal performance. The desktop app also re-indexes after a major version upgrade, which can take an hour on large workspaces and shows high CPU while it runs.

If the web app is slow but the desktop app is not, try a private window first to rule out a browser extension.

## Recovering deleted files

Deleted files go to Trash and are recoverable for 30 days on Starter, and 180 days on Team and Business. Trash does not count against your storage quota.

Permanently emptied Trash cannot be recovered. Version history is separate from Trash: a file that still exists can be rolled back to an earlier version from its detail panel, within the version retention of your plan.
