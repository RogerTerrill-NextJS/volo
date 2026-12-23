# Aviator application approval

Uncompleted invitations retain their current email binding, expiry rules, and password setup. Successful setup creates an application draft. Existing approved and disabled memberships and historical invitation redemptions require no backfill.

The registration submit handler must validate the full application, bind it to the authenticated applicant, and advance that draft to Pending Verification. Secure photo ID upload is deferred under VOLO-267. The application status page displays the applicant-facing status and any information request. It works with the applicant's existing email and password.

The review dashboard calls the approval function with the reviewer's own session and the application revision they reviewed. An active administrator with a current session can start review and then approve, decline, or request more information. Resubmission returns an application to Pending Verification. Approval records the decision and creates an active member in the same transaction. A replay cannot overwrite a decision or reactivate a disabled account.

Coordinate the database and application rollout with registration submission (VOLO-266) and the review dashboard (VOLO-269). Applying the migration changes admission immediately. Publish the compatible application in the same release window once applicants can submit and administrators can review. Verify both operations in the deploy preview with disposable accounts before releasing.
