# Story tests

Acceptance tests written from the owner's goal page before the implementation exists. The page tells one story in 19
steps, from installing Circle to a member's bot compiling on the Hub machine, and lists the situations each step can meet
with the effect the person should see. There is one test file per step, and every test name starts with the case number
of its situation, `S<step>-<ordinal>`, so a red test names the situation that is not delivered yet.

A test is in one of three states:

- it passes today: the effect exists and must not regress;
- it fails today: the effect is decided and not built yet, and the test turns green when its task is delivered;
- `test.todo`: the effect waits for a design or an interface that is not fixed, and the name says what it waits for.

## Rules

- Assertions come from the goal page, never from an implementation. Each test goes through a public entry: a console
  page, a `circle-hub` command or an MCP tool.
- Whoever implements a step does not edit these files. A test that looks wrong is reported to the integrator with the
  test's name and the reason.
- Calls that depend on an interface live in `support/`; when an interface changes, change it there and leave the
  assertions alone.
- Synthetic names and data only, loopback and 192.0.2.0/24 addresses only.

## Running

Each file starts its own temporary PostgreSQL and Hub:

```sh
TZ=UTC node --test --test-concurrency=1 tests/story/step-04-login.test.ts
```

The files are listed in `.github/checks/test-suites.ts` (`NOT_RUN`) because most of them are red until their step is
built. A file moves into `ACCEPTANCE_PATTERNS` of `tools/run-acceptance-tests.ts` in the change that makes all of its
tests pass.
