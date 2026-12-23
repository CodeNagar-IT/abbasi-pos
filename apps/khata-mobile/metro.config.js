const { getDefaultConfig } = require('expo/metro-config');
const path = require('path');

const projectRoot = __dirname;
const monorepoRoot = path.resolve(projectRoot, '../..');

const config = getDefaultConfig(projectRoot);

// Watch workspace packages (e.g. @abbasi-pos/shared)
config.watchFolders = [monorepoRoot];

// Resolve packages from both the app and the hoisted monorepo root
config.resolver.nodeModulesPaths = [
  path.resolve(projectRoot, 'node_modules'),
  path.resolve(monorepoRoot, 'node_modules'),
];

// Enforce a single React and React Native instance across the entire bundle
const singletonPackages = ['react', 'react-native'];
const resolvedSingletons = Object.fromEntries(
  singletonPackages.map((pkg) => [
    pkg,
    path.dirname(require.resolve(`${pkg}/package.json`, { paths: [projectRoot, monorepoRoot] })),
  ]),
);

config.resolver.extraNodeModules = {
  ...config.resolver.extraNodeModules,
  ...resolvedSingletons,
};

const defaultResolveRequest = config.resolver.resolveRequest;
config.resolver.resolveRequest = (context, moduleName, platform) => {
  if (singletonPackages.includes(moduleName)) {
    return context.resolveRequest(
      { ...context, originModulePath: path.join(projectRoot, 'index.ts') },
      moduleName,
      platform,
    );
  }
  if (defaultResolveRequest) {
    return defaultResolveRequest(context, moduleName, platform);
  }
  return context.resolveRequest(context, moduleName, platform);
};

module.exports = config;
