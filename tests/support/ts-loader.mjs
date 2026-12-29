// Node module hooks that let `node --test` run the app's TypeScript sources
// without extra dependencies. Uses the project's own `typescript` devDependency.
//
// - Resolves extensionless relative imports ('../types') to .ts / .tsx files,
//   matching Vite's resolution.
// - Transpiles .ts / .tsx with ts.transpileModule, which drops type-only imports.
import { existsSync, readFileSync, statSync } from 'node:fs';
import { fileURLToPath, pathToFileURL } from 'node:url';
import ts from 'typescript';

const EXTENSIONS = ['.ts', '.tsx', '/index.ts', '/index.tsx'];

export async function resolve(specifier, context, nextResolve) {
  const isRelative = specifier.startsWith('./') || specifier.startsWith('../');
  if (isRelative && context.parentURL && context.parentURL.startsWith('file:')) {
    const base = fileURLToPath(new URL(specifier, context.parentURL));
    const isFile = existsSync(base) && statSync(base).isFile();
    if (!isFile) {
      for (const ext of EXTENSIONS) {
        if (existsSync(base + ext)) {
          return { url: pathToFileURL(base + ext).href, shortCircuit: true };
        }
      }
    }
  }
  return nextResolve(specifier, context);
}

export async function load(url, context, nextLoad) {
  if (url.startsWith('file:') && /\.tsx?$/.test(url)) {
    const filename = fileURLToPath(url);
    const source = readFileSync(filename, 'utf8');
    const { outputText } = ts.transpileModule(source, {
      fileName: filename,
      compilerOptions: {
        module: ts.ModuleKind.ESNext,
        target: ts.ScriptTarget.ES2022,
        jsx: ts.JsxEmit.ReactJSX,
        sourceMap: false
      }
    });
    return { format: 'module', source: outputText, shortCircuit: true };
  }
  return nextLoad(url, context);
}
