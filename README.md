# Studydex

Busca offline numa biblioteca local de PDFs — **pelo conteúdo, não pelo nome do arquivo**.

Aplicativo de desktop que varre uma pasta, lê cada PDF por dentro, descobre título, disciplina,
autor e tópicos reais, e indexa o texto integral. Clique abre o PDF no leitor padrão; outro botão
abre a pasta com o arquivo selecionado.

**Ele se mantém sozinho.** A cada abertura compara a pasta com o cache e processa apenas o que é
novo ou mudou. Jogou um PDF numa pasta? Abre o app, está pesquisável.

---

## O problema que ele resolve

Material de estudo baixado de fontes diferentes acumula nomes que não dizem nada. Um arquivo
chamado:

```
4 DIREITO Adiministrativo.pdf
```

pode ser, por dentro, *"Coletânea de 350 Questões Comentadas de Direito Administrativo e
Raciocínio Lógico"* — um caderno de questões, não a apostila que o nome sugere. Com o erro de
digitação de brinde.

O Studydex mostra o **título verdadeiro**, porque lê de dentro do arquivo.

---

## Índice

- [Como usar](#como-usar)
- [Como funciona](#como-funciona)
  - [Pipeline de indexação](#pipeline-de-indexação)
  - [Adapters de provedor](#adapters-de-provedor)
  - [Motor de busca](#motor-de-busca)
  - [Cache](#cache)
- [Estrutura do projeto](#estrutura-do-projeto)
- [Desenvolvimento](#desenvolvimento)
- [Manutenção: receitas comuns](#manutenção-receitas-comuns)
- [Armadilhas conhecidas](#armadilhas-conhecidas)
- [Decisões de projeto](#decisões-de-projeto)

---

## Como usar

1. Baixe o `Studydex.exe` (ou gere com `npm run dist`) e execute. Não precisa instalar nada.
2. Na primeira vez ele indexa a **Área de Trabalho**, que é a pasta padrão. A barra de progresso
   mostra o andamento e a janela já funciona durante o processo.
3. Use **Pasta…** para apontar para outro lugar — a pasta onde você realmente guarda os PDFs.
   Ele reindexa e segue funcionando. Não há migração a fazer.
4. Digite na caixa de busca. Funciona com:
   - **assunto**: `ciclo de polícia`, `dízima periódica`, `restos a pagar`
   - **siglas**: `LAI`, `LGPD`, `LIMPE`, `CHA`, `SAC` (ver [sinônimos](#4-adicionar-uma-sigla-ao-dicionário))
   - **autor**, **nome do material** ou qualquer expressão do texto
5. **Clique duplo** no cartão, ou o botão **Abrir PDF**, abre no leitor padrão.
   **Abrir pasta** abre o explorador com o arquivo já selecionado.
6. Os seletores filtram por coleção, disciplina, autor e tipo.

**Reindexar** descarta o cache e lê todos os PDFs de novo. Use quando desconfiar que o índice
está desatualizado, ou depois de mexer nas regras de extração.

> O app **nunca escreve** na sua árvore de PDFs. Só lê. Cache e configuração ficam na pasta de
> dados do usuário (`%APPDATA%\studydex\` no Windows).

---

## Como funciona

Três processos, como todo app Electron:

```
┌─────────────────────────────────────────────────────────────┐
│ MAIN  (Node)                                                │
│   indexação, cache, motor de busca, acesso a arquivos       │
│   - varre a pasta raiz                                      │
│   - extrai texto dos PDFs num pool de worker_threads        │
│   - mantém o índice MiniSearch em memória                   │
└───────────────────────────┬─────────────────────────────────┘
                            │ IPC (canais tipados)
┌───────────────────────────┴─────────────────────────────────┐
│ PRELOAD                                                     │
│   expõe window.studydex com uma API restrita                │
└───────────────────────────┬─────────────────────────────────┘
                            │
┌───────────────────────────┴─────────────────────────────────┐
│ RENDERER  (React)                                           │
│   caixa de busca, filtros, lista de resultados              │
│   sem acesso a fs/shell — tudo passa pelo preload           │
└─────────────────────────────────────────────────────────────┘
```

O índice fica no **main**, não no renderer: o texto integral de um acervo grande chega a dezenas
de MB, que não precisam cruzar a ponte IPC a cada tecla.

### Pipeline de indexação

```
abre o app
  └─ lê config (pasta raiz)
       └─ varre recursivamente .pdf, ignorando BACKUP/, _busca/, node_modules/
            └─ para cada PDF: chave = caminho + tamanho + mtime
                 ├─ chave igual à do cache  → reusa, custo zero
                 ├─ nova ou alterada        → extrai e reindexa
                 └─ no cache mas sem arquivo → remove do índice
                      └─ enriquece com sidecar → monta o índice → UI pronta
```

Para cada PDF novo ou alterado:

1. **Extrai o texto** (`scan/extract.ts`) com `pdfjs-dist`, página por página.
2. **Escolhe o adapter** (`scan/adapters/`) pela assinatura do texto.
3. **O adapter preenche** título, disciplina, autor, tópicos do sumário e nº de questões.
4. **Deriva o resto**: coleção (nome da pasta), páginas, leis citadas por regex, id.
5. **Grava no cache** (`index.json` + `txt/<id>.txt`) e indexa.

A extração roda num **pool de `worker_threads`** (núcleos − 1, no máximo 8). Em série, milhares
de páginas levam minutos e a janela fica travada; com o pool a UI segue respondendo.

### Adapters de provedor

Cada fonte formata seus PDFs de um jeito. Em vez de um parser cheio de `if`, cada formato tem um
adapter que sabe reconhecer e ler o seu:

| Adapter | Reconhece por | Cobre |
|---|---|---|
| `gran.ts` | rodapé do provedor | apostilas e cadernos de questões |
| `foraDaCaixa.ts` | marca do provedor na capa | resumos esquematizados |
| `generic.ts` | aceita tudo | editais, gabaritos, anexos, fontes não mapeadas |

A ordem em `adapters/index.ts` importa: o primeiro que reconhece é o que lê, e **o genérico tem
de ser o último** — ele aceita qualquer arquivo e engoliria os outros.

O genérico é a rede de segurança: garante que **nenhum PDF desaparece** do app. Mesmo sem
metadados estruturados, o material fica pesquisável pelo texto integral.

### Motor de busca

`search.ts`. A busca acontece em três passos, e cada um resolve um problema concreto medido num
acervo real:

**1. Consulta literal com `AND`.** Todos os termos são obrigatórios. O padrão do MiniSearch é
`OR`, e isso arruinava a busca por frase: `ciclo de polícia` virava "ciclo OU de OU polícia", e
como *de* aparece em todo documento em português, o acervo inteiro casava — com o PDF mais
volumoso no topo.

**2. Sinônimos como reforço, nunca como exigência.** Entram num passe separado em `OR` com peso
`0,25`, de modo que um material que casa a consulta literal sempre vence um que só casa um termo
relacionado. Misturar os dois numa consulta só fazia os sinônimos inflarem o `OR`.

**3. Bônus de frase exata.** O `AND` exige todos os termos, mas não que estejam juntos. Quem tem
a expressão literal quase sempre é o material certo: `×12` se a frase está no título ou num
tópico, `×4` se está no corpo.

Mais duas regras transversais:

- **Normalização de acento nas duas pontas** (consulta e índice), via `NFD` + remoção de marcas
  combinantes. Sem isso, `orcamento` não acha "orçamento" e o app parece quebrado.
- **Consulta de até 4 caracteres casa por palavra inteira**, sem prefixo nem *fuzzy*. Medido: por
  substring, `CHA` devolvia 10 falsos positivos, casando dentro de "fe**cha**mento" e
  "**cha**ve".

### Cache

Fica na pasta de dados do usuário:

- `index.json` — metadados de todos os materiais, com a chave de invalidação de cada um
- `txt/<id>.txt` — o texto integral de cada PDF
- `config.json` — pasta raiz e lista de pastas ignoradas

A chave de invalidação é `caminho + tamanho + mtime`. Não usa hash do conteúdo de propósito: ler
o PDF inteiro para calcular hash anularia o ganho do cache.

O campo `version` do `index.json` existe para invalidar tudo quando as regras de extração
mudarem. **Se você alterar `extract.ts`, `tableOfContents.ts` ou um adapter, incremente
`CACHE_VERSION` em `scan/cache.ts`** — senão o app continuará servindo os metadados antigos e a
sua correção não terá efeito.

---

## Estrutura do projeto

```
studydex/
├── electron.vite.config.ts   build dos 3 bundles
├── electron-builder.yml      empacotamento do .exe
├── vitest.config.ts
├── src/
│   ├── shared/               usado pelos 3 processos
│   │   ├── types.ts          o contrato do app
│   │   ├── global.d.ts       tipagem de window.studydex
│   │   ├── highlightMarker.ts  marcador de destaque dos trechos
│   │   └── synonyms.json     dicionário global de siglas  ← edite à vontade
│   ├── main/
│   │   ├── index.ts          janela e ciclo de vida
│   │   ├── ipc.ts            handlers de IPC
│   │   ├── config.ts         configuração persistida
│   │   ├── search.ts         motor de busca
│   │   └── scan/
│   │       ├── indexer.ts        orquestra varredura → cache → extração
│   │       ├── walker.ts         varredura e chave de invalidação
│   │       ├── cache.ts          persistência do índice
│   │       ├── extract.ts        pdfjs-dist → texto
│   │       ├── extract.worker.ts worker do pool
│   │       ├── tableOfContents.ts parser de sumário
│   │       ├── text.ts           normalização e regex tolerante
│   │       └── adapters/         um por provedor
│   ├── preload/index.ts      ponte contextBridge
│   └── renderer/             React
│       ├── App.tsx
│       ├── styles.css
│       └── components/
└── tests/                    60 testes
```

---

## Desenvolvimento

```bash
npm install

npm run dev      # app com hot reload
npm test         # 60 testes
npm run build    # typecheck + compila para out/
npm run dist     # gera dist/Studydex.exe
```

**Se `npm run dev` abrir e fechar na hora, ou reclamar de `app` indefinido:** veja
[`ELECTRON_RUN_AS_NODE`](#1-electron_run_as_node-quebra-o-npm-run-dev) nas armadilhas.

Os testes cobrem cinco camadas e **não dependem de nenhum PDF na máquina** — os adapters recebem
texto puro, então são testados com fixtures sintéticas que reproduzem cada layout:

| Arquivo | O que trava |
|---|---|
| `tests/text.test.ts` | normalização de acento, regex tolerante a espaçamento, montagem de linhas |
| `tests/tableOfContents.test.ts` | parser de sumário — cada caso é um bug que já aconteceu |
| `tests/adapters.test.ts` | os três adapters, com fixtures de layout |
| `tests/cache.test.ts` | varredura, invalidação, poda, cache corrompido |
| `tests/search.test.ts` | regras de busca (AND, sinônimos, frase exata, siglas) |

---

## Manutenção: receitas comuns

### 1. Suportar um provedor novo

1. Crie `src/main/scan/adapters/meuProvedor.ts` seguindo a interface `Adapter`:
   - `matches(context)` — barato, decide se o PDF é desse provedor
   - `extract(context)` — devolve título, disciplina, autor, tópicos, questões
2. Registre em `adapters/index.ts`, **antes** do genérico.
3. Incremente `CACHE_VERSION` em `scan/cache.ts`.
4. Acrescente uma fixture em `tests/fixtures/covers.ts` e um caso em `tests/adapters.test.ts`.

### 2. Corrigir a classificação de um material

`analyze()` devolve `adapterUsed`, que diz qual adapter leu o arquivo. Se a classificação está
errada, o problema está nesse adapter.

### 3. Ignorar uma pasta na varredura

Edite `DEFAULT_IGNORED` em `scan/walker.ts`, ou o campo `ignore` no `config.json` da pasta de
dados do usuário.

### 4. Adicionar uma sigla ao dicionário

Edite `src/shared/synonyms.json`:

```json
"NOVASIGLA": ["termo que aparece no pdf", "outro termo relacionado"]
```

A chave é o que você digita; os valores são o que deve ser encontrado no texto. **O dicionário é
global**: uma entrada nova vale para todo o acervo de uma vez, inclusive para PDFs que você
baixar depois.

### 5. Reaproveitar descrições escritas à mão

Se uma pasta tiver `_busca/catalogo.json` no formato abaixo, o indexador casa pelo campo
`arquivo` (relativo à pasta que contém o `_busca/`) e usa as descrições:

```json
{ "materiais": [ { "arquivo": "04 - Direito/01 - Atos.pdf", "descricao": "..." } ] }
```

O indexador procura esse arquivo em **todas** as pastas ancestrais de cada PDF, até a raiz.

---

## Armadilhas conhecidas

Cada uma destas custou tempo. Estão aqui para não custarem de novo.

### 1. `ELECTRON_RUN_AS_NODE` quebra o `npm run dev`

Terminais embutidos em editores feitos com Electron (VS Code, Cursor) exportam
`ELECTRON_RUN_AS_NODE=1`. Essa variável faz o binário do Electron rodar como Node puro: as APIs
do Electron somem e o app morre com `Cannot read properties of undefined (reading 'whenReady')`.

```bash
env -u ELECTRON_RUN_AS_NODE -u ELECTRON_NO_ATTACH_CONSOLE npm run dev
```

Ou rode fora do terminal do editor.

### 2. O pdfjs não entrega texto em ordem de leitura

`getTextContent()` devolve fragmentos **posicionados**, não ordenados. Concatenar na ordem bruta
gruda linhas distintas (`"3 de 338rodape.com.br"`). `buildLines()` agrupa por coordenada Y, com
tolerância de 2pt, e ordena por X dentro de cada linha.

### 3. PDFs desenham o mesmo texto duas vezes

É como muitos PDFs simulam negrito. Sem tratamento, títulos saem como
`"CCiiCLCLoo DDee PPooLÍCLÍCiiAA"` e números de questão como `"001.001."`. `joinFragments()`
descarta fragmentos com o mesmo conteúdo na mesma posição (±1pt).

### 4. Capas quebram em várias linhas visuais

Em fonte grande, um nome de disciplina longo sai em três linhas, e o título em duas. O adapter
reconstrói juntando as linhas em caixa alta (até 3) e tratando o título como o intervalo entre a
disciplina e o marcador de capa.

### 5. A página 1 nem sempre tem texto

Em parte dos PDFs a capa é imagem. O parser varre as **8 primeiras páginas** procurando a
assinatura do provedor, nunca só a primeira.

### 6. Texto estilizado com espaçamento entre letras

Marcas desenhadas com *letter-spacing* são extraídas como `"C o n c u r s e i r o"`. Use
`spacingTolerantRegex()` de `scan/text.ts` para qualquer assinatura de provedor.

### 7. Caracteres invisíveis no código-fonte

O marcador de destaque é U+2063. Está declarado como `String.fromCharCode(0x2063)` em
`shared/highlightMarker.ts`, **nunca como literal** — um caractere invisível no fonte é
impossível de ver na manutenção e faz o `grep` tratar o arquivo como binário.

### 8. Empacotar falha ao criar symlinks

O `electron-builder` tenta extrair bibliotecas do macOS do seu cache de assinatura, e o Windows
exige privilégio para criar symlinks. Como não assinamos o executável, o `npm run dist` já passa
`--config.win.signAndEditExecutable=false`.

---

## Decisões de projeto

| Escolha | Por quê |
|---|---|
| **`pdfjs-dist`**, não binário externo | Extração em JS puro, sem dependência instalada na máquina — é o que permite o executável único. O texto fica a 0,4% do que o `pdftotext` produz, a ~12 ms por página. |
| **MiniSearch**, não SQLite FTS5 | Zero módulo nativo. Evita o `electron-rebuild` do `better-sqlite3`, a maior fonte de dor no empacotamento Windows. Confortável até alguns milhares de PDFs; acima disso, vale migrar. |
| **Índice no processo principal** | O renderer não carrega o texto integral; consulta por IPC com *debounce* de 180 ms. |
| **Somente leitura** | O app nunca renomeia nem move seus PDFs. Impossível perder arquivo por causa dele. |
| **`BACKUP/` ignorada** | Nome comum para pasta de cópias do próprio acervo. Indexá-la duplicaria cada material nos resultados. |
| **Marcador em vez de HTML no trecho** | O trecho vem do conteúdo de um PDF. Devolver HTML abriria caminho para injeção de marcação na interface. |
| **Tema escuro fixo** | Uma tela só, pensada para leitura longa. Um seletor de tema custaria mais do que entregaria. |

### Segurança

`contextIsolation` ligado, `nodeIntegration` desligado, CSP restritiva no `index.html`. O
renderer não alcança `fs` nem `shell`: tudo passa pelos canais declarados em `main/ipc.ts` e
expostos em `preload/index.ts`. Se algo não está nessa lista, a página não consegue fazer.

---

## Licença

[MIT](LICENSE).

O app é um índice local sobre arquivos que já estão no seu computador. Não baixa, não redistribui
e não modifica nada — o conteúdo dos PDFs continua sendo de quem o produziu.
