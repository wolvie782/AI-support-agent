# Account and Security

## Resetting your password

Use Forgot password on the sign-in screen. The reset link is valid for 60 minutes and can only be used once. If it expires, request a new one; old links stop working as soon as a newer one is issued.

Password resets do not sign you out of other devices by default. If you are resetting because you think someone else had access, tick Sign out everywhere on the reset screen, which revokes every active session.

## Password requirements

Passwords must be at least 10 characters and contain at least one letter and one number. We check new passwords against a list of known breached passwords and reject matches.

We do not force periodic password changes. Rotating a strong password on a schedule tends to produce weaker passwords, so we only require a change when there is a reason to believe it was exposed.

## Two factor authentication

Enable 2FA from Settings, then Security. We support authenticator apps using TOTP, and hardware security keys using WebAuthn. SMS codes are not supported because they can be intercepted through SIM swapping.

When you enable 2FA you get ten single-use recovery codes. Store them somewhere other than the password manager that holds your password, otherwise a single compromise gives up both factors.

If you lose both your device and your recovery codes, account recovery requires confirming ownership through the billing contact on file and takes up to three business days. There is no faster path, by design.

## Account lockout

After five failed sign-in attempts the account locks for 15 minutes. The counter resets on a successful sign-in. Being locked out does not mean the account is compromised; it is a rate limit against guessing.

## Sessions and devices

Settings, then Security, then Active sessions lists every signed-in device with its approximate location and last activity. Revoking a session takes effect within one minute.

Sessions expire after 7 days of inactivity. Signing out revokes the session on our side, so the token cannot be reused even if it was copied.

## Single sign-on

SAML SSO is available on the Business plan and works with Okta, Entra ID, Google Workspace and any SAML 2.0 provider. Once SSO is enforced, password sign-in is disabled for everyone in the workspace except designated break-glass admins.

SCIM provisioning is also available on Business, so deactivating someone in your identity provider removes their access here automatically.

## Deleting your account

Settings, then Account, then Delete account. Deletion is scheduled 30 days out and you can cancel it at any point during that window by signing in. After 30 days the data is removed from live systems, and from backups within a further 35 days.

Deleting an account does not automatically cancel a paid subscription on a workspace you own. Cancel the plan first, otherwise the final invoice still issues.
