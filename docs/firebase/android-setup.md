# Jopearl AI Firebase Android setup

## Verified Firebase registration

The supplied Firebase Android configuration identifies:

- Firebase project ID: `jopearl-ai`
- Firebase project number: `435731895428`
- Android package name: `com.jpai.platform`
- Android Firebase app ID: `1:435731895428:android:cb9225b5e75a73e05e9ed1`

These values match the Jopearl AI Android application registration. The Firebase project ID is distinct from the Android application ID.

## Configure the GitHub Actions secret

The build reads `google-services.json` from a repository secret. Note: a copy containing the Firebase client key is currently committed at `apps/android/src/google-services.json`, contrary to this policy. No code or workflow reads it; the owner should restrict the key and decide how to handle the file and its Git history. Add it as a GitHub Actions repository secret:

1. Open the `kyleel2249/jp-ai` repository.
2. Open **Settings → Secrets and variables → Actions**.
3. Select **New repository secret**.
4. Set the name to `FIREBASE_ANDROID_GOOGLE_SERVICES_JSON`.
5. On Android, open the downloaded `google-services.json` file in a text viewer, copy its complete contents (including the opening and closing braces), and paste that raw JSON into the secret value. GitHub Actions repository secrets support multiline values; do not Base64-encode it.
6. Save the secret.
7. Open **Actions → Build Android APK → Run workflow** (or push a new commit to `main`) to generate a fresh APK. Install the APK artifact from that exact successful run; an already-installed APK does not receive Firebase configuration retroactively.

Do not commit the JSON file, paste it into source code, or add it to an ordinary workflow variable. The API key inside this file is a Firebase client key, not a server credential. Restrict its API usage to the Firebase Authentication / Identity Toolkit and Secure Token APIs. Do not add Android application restrictions until the release signing certificate fingerprint is configured for this REST client.

## "Invalid key provided to SecureStore" on sign-in

The installed APK predates the session-key fix (commit `41ac926`). Install an APK built from that commit or later. Account creation may already have succeeded in Firebase before the error appeared, so use **Sign in** rather than **Create account**. Newer builds show a build identifier at the bottom of the sign-in screen.

## Build behaviour

When the secret is present, the Android APK workflow:

- Decodes the configuration into a temporary runner file.
- Verifies project ID `jopearl-ai` and package `com.jpai.platform`.
- Extracts the Firebase Web API key and project identity for the JavaScript Firebase Authentication REST client.
- Supplies the values as Expo public build-time variables; the API key is a client identifier, not a server credential.
- Does not commit the generated Firebase JSON or build-time environment values.

If either secret is absent or the JSON does not match the registered project, package, app ID and Web API key, the release workflow stops before generating an APK. The final APK verification also checks that the Firebase API key is present in the packaged JavaScript bundle. This prevents a successful but unusable release from being published.

## Enable Email/Password authentication

The Android app now includes registration, sign-in, password reset and persistent Firebase sessions. Before testing:

1. Open Firebase Console and select project `jopearl-ai`.
2. Open **Authentication → Sign-in method**.
3. Enable **Email/Password** (the email/password option, not email link).
4. Save the provider settings.
5. Keep **Phone** authentication disabled; it uses SMS and is outside the $0 plan.

The app uses Firebase Authentication's supported Identity Toolkit and Secure Token REST endpoints. It stores the refresh-token session using Expo SecureStore (Android Keystore encryption), refreshes short-lived ID tokens, and sends ID tokens to the backend as Bearer tokens. Conversation content is cached separately in AsyncStorage for offline access. This avoids bundling unused Firestore and gRPC packages. The Android APK workflow extracts the public Firebase client settings from the GitHub Actions JSON secret at build time and embeds them into the app bundle. No API key or JSON file is committed.

The app sends Firebase ID tokens as Bearer tokens when `EXPO_PUBLIC_API_BASE_URL` is configured. No hosted API/database has been provisioned under the $0 policy, so remote conversation synchronisation remains inactive until a compliant host is selected. Local conversation storage is available in the meantime.

Never put Firebase Admin service-account credentials, provider API keys, database passwords, or other server secrets in the Android app or `google-services.json`.
