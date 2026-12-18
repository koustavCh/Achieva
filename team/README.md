# Achieva team testing, Version 31

This branch is based on private commit `9531754acd5d62e3b62fcff1650a7590eb44e657`. Use a new Cloudflare Pages project and an empty D1 database. The owner site and public demonstration have separate deployments. Keep the existing private main branch on Version 31. Keep the team roster and credentials outside source control.

## Building

Use Node 24 and pnpm. After installing dependencies from the lockfile, run the following from the root.

```sh
pnpm run typecheck:libs
pnpm --filter @workspace/achieva-student run typecheck
pnpm run build:team
pnpm run test:team
```

Publish only `dist/team` with its advanced-mode Pages Worker. The other build targets serve different environments. When packaging with direct upload, place the contents at the archive root. Run the files in `drizzle/*.sql` then `team/migrations/*.sql` once in sorted order in the new empty D1 database. Never point this branch at the production database.

## Deployment settings

Use the following production environment bindings on the team project only. Keep preview deployments disconnected.

| Name | Setting |
|---|---|
| DB | D1 binding for the new test database |
| TEAM_HOSTNAME | Exact HTTPS hostname, without scheme or path |
| TEAM_MEMBERS | Secret containing a comma-separated list of approved Rutgers mailboxes |
| TEAM_SECRET | Secret with at least 32 random bytes, encoded in hex. Keep stable across releases. |
| RESEND_API_KEY | Secret for sending only on the verified notify.myachieva.me domain |
| RESEND_INBOX_API_KEY | Dedicated secret with permission to read received email, kept server-side |

An unrecognized hostname is denied. Set the hostname to the test address before opening the team site. Enforce authentication on every data operation. The sign-in page itself is visible without authentication. Removing a mailbox from the roster disables its sessions on deployment. Before reinstating a removed tester, revoke all previous sessions and clear both credential verifiers for that account. A new access code replaces both passwords only after successful confirmation.

## Tester instructions

1. Open the testing site. Select **Activate or recover access** and enter your approved Rutgers address. Enter the eight-digit code within 15 minutes. Keep both generated passwords private. Request a new code to replace a lost pair.
2. Sign in with `instructor` in one tab. Open a fresh tab and sign in as `student` with the other password. Both profiles use the same testing workspace. Only use fictional academic data.
3. The linked student starts as Maya Patel. Edit a grade and verify it in Student. Save a study plan and check the same student through Instructor preview. Refresh after saving, or allow time for automatic updates.
4. Under **Emails → Delivery settings**, send one test. Confirm the matching code in your Rutgers mailbox, then reply directly from the enrolled address without other recipients. In **Emails → Inbox**, select **Refresh**, open the reply and send a follow-up. Confirm it arrives in the same Rutgers conversation.
5. Reminders start in preview. To test them, record consent for your own verified address, choose a course and enable manual review. Use an ungraded future task with high risk. Test automatic delivery on a separate eligible task, then return to preview. Other addresses cannot receive live email. A submitted email cannot be recalled.
6. Instructor workspace settings can reset your academic test records. This restores the linked Student account if removed and turns off reminder consent and delivery. The real inbox and the other testers' records are preserved. Close other editing tabs before resetting.

## Release checks

Keep a separate live checklist for each participant. Record receipt of the delivery code, arrival of the direct reply in that tester's inbox, receipt of the threaded response, opt-in and opt-out behavior, and isolation from the other testers. The compiled tests simulate the provider and cannot establish live inbox placement. Check the deployed CPU metrics and error logs under simultaneous use before widening access.
