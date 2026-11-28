# Jopearl AI Firebase Android setup

## Verified Firebase registration

The supplied Firebase Android configuration identifies:

- Firebase project ID: `jopearl-ai`
- Firebase project number: `435731895428`
- Android package name: `com.jpai.platform`
- Android Firebase app ID: `1:435731895428:android:cb9225b5e75a73e05e9ed1`

These values match the Jopearl AI Android application registration. The Firebase project ID is distinct from the Android application ID.

## Configure the GitHub Actions secret

The repository intentionally does not commit `google-services.json`. Add it as a GitHub Actions repository secret:

1. Open the `kyleel2249/jp-ai` repository.
2. Open **Settings → Secrets and variables → Actions**.
3. Select **New repository secret**.
4. Set the name to `FIREBASE_ANDROID_GOOGLE_SERVICES_JSON`.
5. On Android, open the downloaded `google-services.json` file in a text viewer, copy its complete contents (including the opening and closing braces), and paste that raw JSON into the secret value. GitHub Actions repository secrets support multiline values; do not Base64-encode it.
6. Save the secret.

Do not commit the JSON file, paste it into source code, or add it to an ordinary workflow variable. The API key inside this file is a Firebase client key, not a server credential; restrict its Google Cloud API key usage to the intended Android app and APIs.

## Build behaviour

When the secret is present, the Android APK workflow:

- Decodes the configuration into a temporary runner file.
- Verifies project ID `jopearl-ai` and package `com.jpai.platform`.
- Enables the Google Services Gradle plugin and Firebase BoM/auth SDK through the Expo config plugin.
- Copies the JSON into the generated app module before the release build.
- Does not commit the generated native project or Firebase JSON.

If the secret is absent, the workflow warns and builds without Firebase Gradle integration. A successful APK build in that mode does not prove Firebase is configured.

## Authentication follow-through

Enabling the native Firebase Authentication SDK is not by itself a complete sign-in implementation. The app still needs client authentication screens and token handling, while the FastAPI backend must verify Firebase ID tokens using the Firebase project identity. Enable Email/Password and any additional sign-in providers in Firebase Console before testing those flows.

Never put Firebase Admin service-account credentials, provider API keys, database passwords, or other server secrets in the Android app or `google-services.json`.
