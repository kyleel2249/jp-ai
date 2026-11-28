const {
  withAppBuildGradle,
  withProjectBuildGradle,
} = require("@expo/config-plugins");

const PLUGIN_ID = 'id("com.google.gms.google-services")';
const FIREBASE_BOM = 'implementation(platform("com.google.firebase:firebase-bom:35.2.0"))';
const FIREBASE_AUTH = 'implementation("com.google.firebase:firebase-auth")';

function addToPlugins(contents, line) {
  if (contents.includes(line)) return contents;
  const match = contents.match(/plugins\\s*\\{[\\s\\S]*?\\n\\}/);
  if (!match) throw new Error("Could not find Gradle plugins block for Firebase configuration.");
  return contents.replace(match[0], match[0].replace(/\\n\\}/, `\\n    ${line}\\n}`));
}

function addFirebaseDependencies(contents) {
  let result = contents;
  for (const dependency of [FIREBASE_BOM, FIREBASE_AUTH]) {
    if (result.includes(dependency)) continue;
    const match = result.match(/dependencies\\s*\\{[\\s\\S]*?\\n\\}/);
    if (!match) throw new Error("Could not find app Gradle dependencies block for Firebase SDK.");
    result = result.replace(match[0], match[0].replace(/\\n\\}/, `\\n    ${dependency}\\n}`));
  }
  return result;
}

module.exports = function withFirebaseAndroid(config) {
  if (process.env.JOPEARL_FIREBASE_ANDROID !== "true") return config;

  config = withProjectBuildGradle(config, (mod) => {
    if (mod.modResults.language !== "kt") {
      throw new Error("Jopearl AI Firebase setup expects Gradle Kotlin DSL.");
    }
    mod.modResults.contents = addToPlugins(
      mod.modResults.contents,
      'id("com.google.gms.google-services") version "4.6.0" apply false'
    );
    return mod;
  });

  config = withAppBuildGradle(config, (mod) => {
    if (mod.modResults.language !== "kt") {
      throw new Error("Jopearl AI Firebase setup expects Gradle Kotlin DSL.");
    }
    let contents = addToPlugins(mod.modResults.contents, PLUGIN_ID);
    contents = addFirebaseDependencies(contents);
    mod.modResults.contents = contents;
    return mod;
  });

  return config;
};
