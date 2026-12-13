/**
 * Configuração persistida do app.
 *
 * Um único JSON em `app.getPath('userData')`. Sem dependência externa: é um
 * arquivo com dois campos.
 */
import { app } from 'electron';
import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import type { Config } from '@shared/types';
import { DEFAULT_IGNORED } from './scan/walker';

/** Caminho do arquivo de configuração. */
function configPath(): string {
  return join(app.getPath('userData'), 'config.json');
}

/**
 * Configuração inicial, usada na primeira execução.
 *
 * A raiz começa na Área de Trabalho porque é onde a maioria das pessoas deixa
 * as pastas que usa no dia a dia. Pode ser trocada pela interface a qualquer
 * momento, e não há migração a fazer: o app apenas reindexa a partir da nova
 * raiz.
 */
export function defaultConfig(): Config {
  return {
    root: app.getPath('desktop'),
    ignore: [...DEFAULT_IGNORED],
  };
}

/**
 * Lê a configuração do disco.
 *
 * Qualquer problema (arquivo ausente, JSON inválido, campo faltando) resulta
 * na configuração padrão: o app nunca deve deixar de abrir por causa da
 * configuração.
 */
export async function readConfig(): Promise<Config> {
  const fallback = defaultConfig();
  try {
    const raw = await readFile(configPath(), 'utf8');
    const stored = JSON.parse(raw) as Partial<Config>;
    return {
      root: typeof stored.root === 'string' && stored.root ? stored.root : fallback.root,
      ignore: Array.isArray(stored.ignore) ? stored.ignore : fallback.ignore,
    };
  } catch {
    return fallback;
  }
}

/** Grava a configuração no disco. */
export async function writeConfig(config: Config): Promise<void> {
  await mkdir(app.getPath('userData'), { recursive: true });
  await writeFile(configPath(), JSON.stringify(config, null, 2), 'utf8');
}
