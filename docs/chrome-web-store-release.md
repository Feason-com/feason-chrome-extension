# Releasing to the Chrome Web Store

Pushing a version tag uploads that commit's package and submits it for review. Google still reviews every release, and Chrome updates installed copies after approval.

## Release

1. Merge the version bump (`extension/manifest.json`, `package.json`, `CHANGELOG.md`) into `main`.
2. Tag that commit and push the tag:

   ```sh
   git tag v1.4.2 <commit> && git push origin v1.4.2
   ```

`.github/workflows/release-chrome-web-store.yml` then runs the tests, packages the extension, uploads it, and submits it. It stops without submitting when:

- the tag does not match the manifest version, or the commit is not on `main`
- a test fails
- another release is in review or approved and waiting to be published (it never cancels one)
- the version is not newer than the published one
- the store reports a warning or an upload error

To read the current store status, run **Release to Chrome Web Store** by hand from the Actions tab. A manual run never uploads or submits.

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
  --attribute-condition="assertion.repository_owner_id == '$OWNER_ID' && assertion.repository_id == '$REPO_ID' && assertion.environment == 'chrome-web-store' && (assertion.ref == 'refs/heads/main' || assertion.ref.startsWith('refs/tags/v'))"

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

Then open **Settings > Environments** and create `chrome-web-store`. Under **Deployment branches and tags**, allow only the branch `main` and tags matching `v*`. Adding yourself as a required reviewer is optional; every release then waits for your approval in GitHub.

### 4. Check it

Run **Release to Chrome Web Store** by hand from the Actions tab. It should print the published version.

## Turning it off

Remove the service account email from the dashboard's **Account** section. That cuts off store access at once.
