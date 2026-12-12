# Check `thunks`: HTTP calls only inside feature thunks

Rule `zl/no-http-outside-thunks` of the kit's ESLint config. It is an error; `zl-lint init` lowers it to a warning in `eslint.config.mjs` while the app has calls outside thunks, and the skill (never this item's fix) puts it back once the last one is fixed. An HTTP call (`fetch`, `XMLHttpRequest`, `axios`, `ky`…) lives only in the feature's thunks, `features/<feature>/store/<feature>.thunks.ts`, next to its slice. Components and hooks only dispatch the thunk, and the slice of the feature keeps what came back. Allowed outside thunks: `app/api/`, any `server/` folder, and tests.

Every call going through a thunk is what lets the app see, in one place, that it is waiting on the network (a global loader listens to the thunks' `pending`/`fulfilled`/`rejected`). A call left in a component is invisible to it.

## 1. Which case is the file

Grep who imports the file's exports across `src/`, ignoring tests:

| Who calls it | What it is | Where it goes |
|---|---|---|
| only `app/api/**` routes or other server files | server code: it carries a secret or calls the backend directly | **move** it to `src/core/server/` (step 5), no thunk |
| hooks or components of one feature | a client call of that feature | **thunk** in that feature (steps 2–4) |
| hooks or components of several features | a client call shared by features | **thunk** in the feature whose slice keeps the data; the others import it from that feature's `index.ts` |
| a component or hook directly calling `fetch`/`axios` | the same, without a service in the middle | **thunk**, as above |

The item's `pages` say which screens reach the file; the callers say which feature owns it.

## 2. The typed helper, once per app

If `src/core/state` has no `createAppAsyncThunk`, create it, next to the typed hooks, and export it from `src/core/state/index.ts`:

```ts
// src/core/state/create-app-async-thunk.ts
import { createAsyncThunk } from "@reduxjs/toolkit";

import type { AppDispatch, RootState } from "./store";

/** createAsyncThunk with the app's types: state, dispatch and a string error. */
export const createAppAsyncThunk = createAsyncThunk.withTypes<{
  state: RootState;
  dispatch: AppDispatch;
  rejectValue: string;
}>();
```

`import type` keeps the store → slice → thunk → store cycle out of the runtime.

The thunks import the helper **from its own file**, `@/core/state/create-app-async-thunk`, never from the `@/core/state` barrel: the slice imports the thunks for its `extraReducers`, and the barrel loads `store.ts`, which loads the slice — a runtime cycle that leaves `createAppAsyncThunk` undefined (`createAppAsyncThunk is not a function` in the tests).

## 3. The feature's store and its thunks

A feature keeps its Redux pieces in one folder, `features/<feature>/store/`:

- `<feature>.slice.ts` — the slice;
- `<feature>.thunks.ts` — **every thunk of the feature**, one export per call, named by what it does in the language of the code around it (`buscarEncerrados`, `anotarNoCrm`);
- `index.ts` — re-exports what the rest of the app uses, and the feature's `index.ts` has `export * from "./store"`.

When the feature still keeps its slice somewhere else (`state/ligacoes-slice.ts`), its first thunk moves it: `mv` the folder to `store/`, the slice to `<feature>.slice.ts` and its test to `<feature>.slice.test.ts`, then fix every import (the folder's `index.ts`, `core/state/store.ts`, hooks, tests). A feature with no slice yet starts `store/` with the thunks file. A later thunk of the same feature goes into the same `<feature>.thunks.ts`.

A feature that still has the old `thunks/` folder (`thunks/<verb>-<thing>.thunk.ts` and its `index.ts`) moves those thunks into `<feature>.thunks.ts` in the same change, and their tests into `<feature>.thunks.test.ts`; the folder goes, and the imports follow (`export * from "./thunks"` in the feature's `index.ts` becomes `export * from "./store"`). The kit's rule reports the old folder.

The body is the old service's body, moved, with three changes:

- `fetch` gets the thunk's `signal`, so a screen that unmounts cancels its request;
- an answer that is an error becomes `rejectWithValue(<message>)` instead of `throw`, keeping the old message;
- the return type is the data, as before.

```ts
// features/encerrados/store/encerrados.thunks.ts
import { createAppAsyncThunk } from "@/core/state/create-app-async-thunk";
import type { Encerrado } from "@/core/types/encerrado";

/** Keep the old service's doc comment: why it calls the app's own origin, why it fails loudly. */
export const buscarEncerrados = createAppAsyncThunk(
  "encerrados/buscar",
  async (_: void, { signal, rejectWithValue }) => {
    const resposta = await fetch("/api/encerrados", { signal });

    if (!resposta.ok) {
      return rejectWithValue(`Falha ao buscar o CRM: ${resposta.status}`);
    }

    const dados: unknown = await resposta.json();

    if (!Array.isArray(dados)) {
      return rejectWithValue("Resposta inesperada ao buscar o CRM");
    }

    return dados as Encerrado[];
  },
);
```

A call with arguments takes them as the first parameter (`async (idAssunto: number, { signal, rejectWithValue })`; several → one object). Helpers that only build a URL or parse a body and don't call the network stay where they are, or move next to the thunk if only it uses them.

## 4. The slice and the callers

**Data the app shows** (a list, a detail) goes through the slice: the thunk's three actions replace the hand-made "started / loaded / failed" reducers.

```ts
extraReducers: (builder) => {
  builder
    .addCase(buscarEncerrados.pending, (state) => {
      state.carregando = true;
      state.erro = null;
    })
    .addCase(buscarEncerrados.fulfilled, (state, action) => {
      state.encerrados = action.payload;
      state.carregando = false;
    })
    .addCase(buscarEncerrados.rejected, (state, action) => {
      // A request cancelled by an unmount (or React's double effect in dev)
      // is not a failure, and the next request is already pending.
      if (action.meta.aborted) return;
      state.carregando = false;
      state.erro = action.payload ?? action.error.message ?? "Erro desconhecido";
    });
},
```

Remove the reducers and action exports the thunk replaced, and every import of them. Comments that explain a behavior (keeping the old list on a failed reload) stay, on the case that does it now.

The **hook** that loaded the data now only dispatches, and cancels on cleanup. The `cancelado` flag goes: the abort does its job.

```ts
useEffect(() => {
  const pedido = dispatch(buscarEncerrados());
  return () => pedido.abort();
}, [dispatch, tentativa]);
```

A **write** called from a component (save a note, register a call) is dispatched and unwrapped there. State that is only the component's own UI — a button locked while saving, the step of a modal — may stay in the component; data other screens read goes in the slice.

```ts
const dispatch = useAppDispatch();

const registrar = (): void => {
  dispatch(registrarNaoAtendeu(ligacao.id))
    .unwrap()
    .then(handleRegistrado)
    .catch(handleFalha);
};
```

The component no longer imports anything from `core/services`.

## 5. Server code: move, don't wrap

A file only `app/api/**` or other server files use moves as it is to `src/core/server/<same-name>.ts`, with its test next to it. Update the imports of the routes. Nothing else changes: it is allowed there because it never reaches the browser.

## 6. Tests

- The old service test becomes the thunk's test, in `<feature>.thunks.test.ts` next to the thunks file (one `describe` per thunk): keep `vi.stubGlobal("fetch", …)` and its cases, dispatch on `makeStore()` and assert the state through the slice's selectors, or `await expect(store.dispatch(thunk(arg)).unwrap()).rejects…` for a write. Assert `fetch` was called with the URL, method and body as before; `signal` is extra, so use `expect.objectContaining` for the init.
- Tests of hooks, components and pages that `vi.mock("@/core/services/<file>")` stop mocking the service: stub `fetch` instead, render with a real store (the app's `makeStore()` through the same provider the test already uses), and keep asserting what the user sees.
- The slice test drops the removed reducers and covers the three cases, including the `aborted` one.

## 7. Clean up

When nothing imports the old service any more, `rm` it and its test. A file that still has exports someone uses keeps only those, and the check must no longer list it.

## Done when

- `check.mjs --json --check thunks` no longer lists the item's file, and lists no new one;
- `pnpm lint` and `pnpm test` add no failure to the baseline.
