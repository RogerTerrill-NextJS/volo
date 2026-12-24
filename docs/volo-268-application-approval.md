# Aviator application approval

Uncompleted invitations retain their current email binding, expiry rules, and password setup. Successful setup creates an application draft. Existing approved and disabled memberships and historical invitation redemptions require no backfill.

The registration submit handler validates the full application, binds it to the authenticated applicant, and advances the draft to Pending Verification. Secure photo ID upload is deferred under VOLO-267. The application status page displays the applicant-facing status and any information request. It works with the applicant's existing email and password.

The review dashboard at `/admin/applications` calls the approval function with the reviewer's own session and the application revision they reviewed. An active administrator with a current session can start review and then approve, decline, or request more information. Resubmission returns an application to Pending Verification. Approval records the decision and creates an active member in the same transaction. A replay cannot overwrite a decision or reactivate a disabled account.

The registration submit handler calls `submit_pilot_registration` to save the username and policy acknowledgments alongside the applicant's name, pilot certificate, ratings, and home airport with the submitted revision. The review dashboard shows the verified invitation email and the latest submitted details. Before approving, record a manual credential match with the FAA source or reference and the date checked. Use the applicant-facing message for any request to resubmit. Internal notes and FAA verification records are visible to reviewers only.

Set the server-only `VOLO_REGISTRATION_POLICIES` variable in the deploy environment with the approved Terms of Service and Privacy Policy links and versions, using the format in `.env.example`. Both URLs must use HTTPS. Change the version whenever the corresponding policy changes. The application form is unavailable until both policies are configured. Each submission records the versions and acknowledgment time.

For registration testing on Vercel, set `VOLO_REGISTRATION_PREVIEW_POLICIES=true` for the VOLO-266 Git branch in the Preview environment. With no approved policies configured, that deployment serves labeled test copies of both documents. Use fictional pilot details and an authorized test account. This setting does not provision the invitation configuration or apply database migrations.

Coordinate the database and application rollout with registration submission (VOLO-266) and the review dashboard (VOLO-269). Applying the migration changes admission immediately. Publish the compatible application in the same release window once applicants can submit and administrators can review. Verify both operations in the deploy preview with disposable accounts before releasing.
