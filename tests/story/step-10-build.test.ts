// Story step 10, "按提示搭好跳板机、路由器和设备" (only when he chose to build a new environment instead of connecting an
// existing one). Written from the owner's target page, not from the code.
//
// The step itself is physical work in a machine room: a person fits the jump host, the router and the devices, wires them and
// sets their addresses. Circle and the Hub take no part in the wiring. What the Hub gives him is knowledge: the Hub's own
// documentation skill ("Hub 的文档技能", loaded into Circle), from which Circle answers what he asks. That skill does not exist
// yet and its design is not fixed, so all three cases of this step are test.todo that says what it waits for, with the effect the
// target names in the comment above it. When the design is fixed, each todo becomes a test that asks the skill through the door
// Circle uses and reads what it answers.
//
// Today (11-27): Circle finds no such document; what the Hub can say about the environment a mind map needs is only what
// test-bed says about an inventory an administrator already published (step 09 and 11 tests).
//
// Run: TZ=UTC node --test --test-concurrency=1 tests/story/step-10-build.test.ts
import { test } from 'node:test';

// S10-1  The devices he has differ from the list (fewer of them, or another model).
// Target: he tells Circle what he actually has. Circle says which original cases (原始用例) of the mind map can be compiled with
// it and which cannot, and for each that cannot, what is missing. The Hub's documentation skill is where the requirements are
// written down: which kind of device, how many, which model or version, which license each kind of original case needs.
// Expected effect when built: given a description of the devices he has (for example one load balancer instead of two, or a
// model the skill does not list), the skill's answer names the original cases that cannot be compiled and the missing device or
// license for each, and does not name one that can.
test.todo('S10-1 等 Hub 文档技能的设计定下来：手里的设备和清单不一样（数量少，或者型号不同），他把实际有的告诉 Circle，Circle 说明哪些原始用例能编，哪些不能');

// S10-2  He is unsure halfway (how a cable goes, how an address is set).
// Target: he asks Circle at any time. Circle looks the answer up in the Hub's documentation skill and answers from it.
// Expected effect when built: the skill has an entry for wiring (which port of which device to which) and one for addresses
// (which address or subnet each device role takes); a question about either is answered with what the skill says, as far as he
// asks: the more detail he asks for, the more of the skill is read out. An answer that is not in the skill says so instead of
// inventing one.
test.todo('S10-2 等 Hub 文档技能的设计定下来：搭到一半拿不准（线怎么接，地址怎么配），随时问 Circle，Circle 查 Hub 的文档技能回答');

// S10-3  What the jump host needs.
// Target: the Hub's documentation skill says what the jump host needs, in three things: what system it runs, which devices it
// must be able to reach, and whether it must be able to reach the Internet.
// Expected effect when built: the skill's text on the jump host states all three, each as a statement a person can act on:
//   1. the system the jump host runs (an operating system, and what of it is needed);
//   2. which devices it must be able to reach (every device of the environment: the devices under test, the router, the client,
//      the server and the console), and over what;
//   3. whether it must reach the Internet, and for what (the program that does the device verification is installed on it); a
//      jump host that cannot is told what to do instead (step 11, case 11: the program is copied over from his own computer).
test.todo('S10-3 等 Hub 文档技能的设计定下来：跳板机要什么条件，文档里写明三项：什么系统、要能连到哪些设备、要不要能上外网');
