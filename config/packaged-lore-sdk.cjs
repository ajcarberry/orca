const { cpSync } = require('node:fs')
const { join } = require('node:path')

// Targets Lore publishes a native library for; elsewhere the SDK's JS ships alone and its import fails cleanly.
const LORE_SDK_NATIVE_PACKAGES = {
  'darwin-arm64': '@lore-vcs/sdk-arm64-apple-darwin'
}

/** What koffi 2's index.js loads on a target; the rest is C++ source, docs and other targets' addons. */
function koffiRuntimeFiles(electronPlatformName, architecture) {
  return [
    'LICENSE.txt',
    'index.js',
    'package.json',
    join('build', 'koffi', `${electronPlatformName}_${architecture}`, 'koffi.node')
  ]
}

/**
 * The packages the Lore helper loads the SDK from: the SDK, then where Lore ships a native library,
 * the koffi it pins and the target's platform package. Both resolve from the SDK's directory, as
 * Node does at runtime. koffi and nativeLibrary are null where the target has no native library.
 */
function loreSdkRuntimePackages(readPackage, electronPlatformName, architecture) {
  const sdk = readPackage('@lore-vcs/sdk')
  const native = LORE_SDK_NATIVE_PACKAGES[`${electronPlatformName}-${architecture}`]
  if (!native) {
    return { sdk, koffi: null, nativeLibrary: null }
  }
  return {
    sdk,
    koffi: readPackage('koffi', sdk.packageDir),
    nativeLibrary: readPackage(native, sdk.packageDir)
  }
}

/** Copy the Lore SDK into the slice's resources/node_modules, outside asar where koffi can dlopen it. */
function copyPackagedLoreSdk(readPackage, resourcesDir, electronPlatformName, architecture) {
  // beforePack's assertPackagedNativeVariantsInstalled already failed any real build missing these;
  // only an afterPack driven without it (packaging tests) gets here without them.
  if (missingLoreSdkPackages(readPackage, electronPlatformName, architecture).length > 0) {
    return
  }
  const { sdk, koffi, nativeLibrary } = loreSdkRuntimePackages(
    readPackage,
    electronPlatformName,
    architecture
  )
  const nodeModulesDir = join(resourcesDir, 'node_modules')
  const sdkTarget = join(nodeModulesDir, ...sdk.name.split('/'))
  cpSync(sdk.packageDir, sdkTarget, { recursive: true, dereference: true })
  if (!koffi) {
    return
  }
  // Nested under the SDK: the flat node_modules/koffi is transcribe-cpp's koffi 3, and the SDK pins 2.
  for (const file of koffiRuntimeFiles(electronPlatformName, architecture)) {
    cpSync(join(koffi.packageDir, file), join(sdkTarget, 'node_modules', 'koffi', file))
  }
  // Beside the SDK, where its createRequire finds the platform package.
  cpSync(nativeLibrary.packageDir, join(nodeModulesDir, ...nativeLibrary.name.split('/')), {
    recursive: true,
    dereference: true
  })
}

/** The Lore SDK packages a target needs that this install lacks (install:release adds other CPUs). */
function missingLoreSdkPackages(readPackage, electronPlatformName, architecture) {
  try {
    loreSdkRuntimePackages(readPackage, electronPlatformName, architecture)
    return []
  } catch (error) {
    return [String(error.message ?? error)]
  }
}

module.exports = {
  copyPackagedLoreSdk,
  missingLoreSdkPackages
}
