// Public API of the knowledge-flow workflow pack.
export {
  IDENTITY,
  PACK_DIR,
  computeManifest,
  manifestText,
  packFiles,
  stage,
  type Manifest,
  type ManifestEntry,
} from './pack-files.ts';
export { default as project, type ProjectionResult } from './functions/project.ts';
