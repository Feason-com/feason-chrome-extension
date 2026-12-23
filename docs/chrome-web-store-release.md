# Releasing to the Chrome Web Store

Only an explicit workflow dispatch on protected `main` can submit a release. A version tag is optional bookkeeping; it does not authorize Google access or trigger a release. Google still reviews every submission, and Chrome updates installed copies after approval.

## Release

1. Merge the version bump (`extension/manifest.json`, `package.json`, `CHANGELOG.md`) into protected `main`, after its required checks.
2. Open **Release to Chrome Web Store** in Actions and run it on `main` with `operation=submit`, the exact manifest `version`, and the full reviewed `source_sha` that matches the dispatch commit. Or set `REVIEWED_MAIN_SHA` to the exact confirmed commit and use the equivalent command:

   ```sh
   gh workflow run release-chrome-web-store.yml --ref main -f operation=submit -f version=1.4.2 -f source_sha="$REVIEWED_MAIN_SHA"
   ```

The workflow stops without requesting publisher access or submitting when the ref is not `main`, the exact version/commit does not match, or a test fails. It leaves pending/staged releases alone, rejects non-newer releases, and stops on store warnings or upload errors. Status is the default operation and does not upload or submit.

The environment and Google provider both restrict access to protected main. Merely naming a tag or running an altered workflow from an unreviewed branch must not permit acquiring the publisher credential. Keep the default branch protected, including for automated actors. Do not weaken branch protection, add tag grants, or share long-lived keys.

Listing copy, screenshots, privacy answers, and new permission justifications are still edited in the developer dashboard. If a release needs any of those, update them there first.

## One-time setup

There is no key or password to store. GitHub proves its identity to Google and gets an access token that lasts 15 minutes.

### 1. Google Cloud

Sign in as an owner of the Google Cloud project that will hold this access. Open [Cloud Shell](https://shell.cloud.google.com), set the project ID on the first line, and run:

```sh
PROJECT_ID="your-project-id"
REPO_ID="1336782851"   # Feason-com/feason-chrome-extension
OWNER_ID="305114258"   # Feason-com
ACCOUNT="chrome-web-store-release@$PROJECT_ID.iam.gserviceaccount.com"

gcloud config set project "$PROJECT_ID"
gcloud services enable chromewebstore.googleapis.com iam.googleapis.com \
  iamcredentials.googleapis.com sts.googleapis.com

gcloud iam service-accounts create chrome-web-store-release \
  --display-name="Chrome Web Store release"

gcloud iam workload-identity-pools create github --location=global

gcloud iam workload-identity-pools providers create-oidc feason-chrome-extension \
  --location=global --workload-identity-pool=github \
  --issuer-uri="https://token.actions.githubusercontent.com" \
  --attribute-mapping="google.subject=assertion.sub,attribute.repository_id=assertion.repository_id" \
  --attribute-condition="assertion.repository_owner_id == '$OWNER_ID' && assertion.repository_id == '$REPO_ID' && assertion.environment == 'chrome-web-store' && assertion.ref == 'refs/heads/main' && assertion.event_name == 'workflow_dispatch' && assertion.workflow_ref == 'Feason-com/feason-chrome-extension/.github/workflows/release-chrome-web-store.yml@refs/heads/main'"

PROJECT_NUMBER="$(gcloud projects describe "$PROJECT_ID" --format='value(projectNumber)')"
gcloud iam service-accounts add-iam-policy-binding "$ACCOUNT" \
  --role="roles/iam.workloadIdentityUser" \
  --member="principalSet://iam.googleapis.com/projects/$PROJECT_NUMBER/locations/global/workloadIdentityPools/github/attribute.repository_id/$REPO_ID"

echo "GCP_SERVICE_ACCOUNT=$ACCOUNT"
echo "GCP_WORKLOAD_IDENTITY_PROVIDER=projects/$PROJECT_NUMBER/locations/global/workloadIdentityPools/github/providers/feason-chrome-extension"
```

Keep the two lines it prints at the end. They are identifiers, not secrets.

### 2. Chrome Web Store dashboard

Sign in with the account that owns the listing. It needs 2-step verification.

1. Under **Account**, add the service account email (the `GCP_SERVICE_ACCOUNT` value). A publisher can have only one.
2. Under **Publisher > Settings**, copy the publisher ID.

### 3. GitHub

In this repository, open **Settings > Secrets and variables > Actions > Variables** and add three repository variables:

- `CWS_PUBLISHER_ID`
- `GCP_SERVICE_ACCOUNT`
- `GCP_WORKLOAD_IDENTITY_PROVIDER`

Then open **Settings > Environments** and create `chrome-web-store`. Under **Deployment branches and tags**, allow only the branch `main`, with no tag rules. Adding yourself as a required reviewer is optional; every release then waits for your approval in GitHub.

### 4. Check it

Run **Release to Chrome Web Store** on `main` with `operation=status`. It should print the published version. Confirm the existing provider attribute condition matches the exact main-only workflow above; never reuse a provider with a wildcard tag condition.

## Turning it off

Remove the service account email from the dashboard's **Account** section. That cuts off store access at once.
