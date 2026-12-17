# plan-ir@1 字段一览（脚本编写写的计划文件；由 plan-ir.schema.json 和 tables/plan-ir-notes.json 生成；带 * 的是必填；“—”后面是这个字段的说明）

schema*: 固定为 "plan-ir@1" — 写这个值，check-plan.ts 和提交工具就按 plan-ir@1 读这份文件，由程序下沉成 Hub 收的形状
item*: string（非空） — 这条用例的条目编号（items/<n>.json 的 id）
handling*: "handled" | "skipped" — handled：写出计划；skipped：这条用例不编写，另写 reason，计划内容不写
reason: string（非空） — handling 为 skipped 时写：不编写的原因
text: string（非空） — 对这份计划的一句话说明；不写时程序填一句固定的话
address_bindings: 对象 — 计划里用到的每个测试环境地址在这里起一个名字（键，只用字母、数字和下划线），命令、断言和期望里写 ${addr:<名字>}，程序下沉时换成选出的地址；测试环境清单里的地址不直接写进计划：
  <名字>: 对象：
    role*: "dut_interface" | "backend_server" | "client_host" | "leased_ip" | "custom" — 从哪里选地址。dut_interface：清单里类型为 load-balancer 的设备的接口地址；backend_server：类型为 server 的设备的接口地址，或清单里登记在这类设备上的服务地址；client_host：类型既不是 load-balancer 也不是 console 的设备的接口地址；leased_ip：本次预订占着的这套测试环境的地址里最小的一个；custom：不选，直接用 literal 写的地址。前三种有多个候选时，按运行环境配置里席位的顺序、设备名、地址从小到大取第一个
    family*: "ipv4" | "ipv6" — 地址族
    device: string（非空） — 只从清单里这个名字的设备选
    same_subnet_as: string（非空） — 另一个地址的名字：选与它同一网段的地址
    exclude_seats: 列表，每项 string（非空） — 不从清单里这些名字的设备选
    literal: string（非空） — role 为 custom 时写：地址原值（只有这里可以写不在测试环境清单里的地址）
    author_case_literal: string（非空） — 这个名字替换的是原始用例里的哪个地址（作者写的原值）；写了它，程序登记一条把作者地址换成选出的地址的替换
    service: 对象：
      proto*: "tcp" | "udp"
      port*: integer（1..65535）
      name: string（非空）
      application: string（非空）
cleanup_mode: "auto" | "none" | "manual" — 不写等于 auto。auto：程序按产品声明的逆操作，为改配置的设备命令在计划末尾逆序补上清理；既推不出逆操作、运行器收尾时也不清的命令，check-plan.ts 会点名。none：声明这份计划没有要清理的改动，有要清理的改配置命令时被拒。manual：清理只按 manual_cleanup_blocks 做，只读的、逆操作能按规则推出的、运行器会清的命令不能用它
manual_cleanup_blocks: 列表 — cleanup_mode 为 manual 时写：每项是一条清理，每项：
  step_or_block_id*: string（非空） — 被清理的那一步或那一块的 id
  call*: 对象 — 清理时执行的调用：
    object*: string（非空）
    method*: string（非空）
    args*: 列表，每项 string
    keywords*: 对象；其余键的值：string | integer（0..）
  description: string（非空）
  author_step_refs: 列表（至少 1 项），每项 string（非空）
  precondition_locator: 引文的位置（写法见文末） — 这条清理是补齐的前提步骤的逆操作时，它的来源的位置
  reason*: string（非空）
  rationale*: string（非空）
slot_bindings: 列表 — 重组记录里各项期望对应的断言。execution_requirements 逐项覆盖原始期望时省略，程序按原始引用绑定。使用实体检查点时填写断言 id，每项：
  slot*: string（非空） — 期望的编号（重组记录 expected_results.slots 里的 slot_id）
  assertions*: 列表（至少 1 项），每项 string（非空） — 实现这条期望的断言的 id
steps: 列表 — 线性写法的步骤，与 expects 配套；有 blocks 时不读它，每项：
  id: string（非空）
  object*: string（非空）
  method*: string（非空）
  args*: 列表，每项 string
  keywords*: 同 plan-ir.manual_cleanup_blocks[].call.keywords
  description: string（非空）
  author_step_refs: 列表（至少 1 项，至多 32 项），每项 string（非空）
  precondition_locator: 引文的位置（写法见文末） — 这一步是补齐的前提步骤时，它的来源的位置（下沉后是 precondition_source，说明见计划字段一览）
execution_requirements: 列表（至少 1 项） — 受管步骤的结构化判据。after 为步骤序号，expectation 引用原始期望，criterion 为该方法认证的判据版本。逐项覆盖全部期望时，expects 为空，每项：
  after*: integer（1..）
  expectation*: string（非空）
  criterion*: string（非空）
expects: 列表 — 线性写法的期望，与 steps 配套；有 blocks 时不读它，每项：
  id: string（非空）
  op: "not_found"
  after*: integer（1..） — 在第几条产生输出的命令之后检查，从 1 数，等待不算
  text: string（非空） — 要在输出里找的文字；不写时取 locator 切出的原文
  locator*: 引文的位置（写法见文末）
  basis: "model_judgment"
  rationale: string（非空）
blocks: 列表 — 分块写法，写了它就按它下沉。各种类的必填和可选字段用 contract-lookup.ts --block <种类> 查；它给的是下沉后的形状，在这份文件里有三处不同：引文写 locator，不写 quote；地址写 ${addr:<名字>}；cleanup_mode 不是 manual 时不写 cleanup，每项：
  id*: string（非空）
  kind*: "CONFIG" | "OBSERVE_ASSERT" | "OBSERVE_ONLY" | "CAPTURE" | "SELECT_CELL" | "CAPTURE_COMPARE" | "EXPECT_FROM" | "SLEEP" | "STEP" | "RESTORE_FROM"
  description: string（非空）
  author_step_refs: 同 plan-ir.steps[].author_step_refs
  call: 对象：
    object*: string（非空）
    method*: string（非空）
    args*: 列表，每项 string
    keywords*: 同 plan-ir.manual_cleanup_blocks[].call.keywords
  output: string（非空）
  register: string（非空）
  input_register: string（非空）
  from: string（非空）
  for: string（非空）
  expected_from: string（非空）
  left: string（非空）
  right: string（非空）
  relation: string（非空）
  op: string（非空）
  locator: 引文的位置（写法见文末） — 这一块的引文的位置（下沉后是这一块的 quote）
  expectation: string（非空）
  criterion: string（非空）
  table: 对象：
    format*: string（非空）
    separator*: string
    columns*: integer（1..）
    header*: boolean
  column: integer（1..）
  select: 对象；可带其它键
  assertions: 列表，每项：
    id*: string（非空）
    output*: string（非空）
    op*: string（非空）
    literal: string（非空） — 要在输出里核对的文字；不写时取 locator 切出的原文
    count: integer（1..）
    expectation*: string（非空）
    locator*: 引文的位置（写法见文末） — 这条断言的引文的位置（下沉后是这条断言的 quote）
    criterion: string（非空）
block_context: 对象 — 分块写法的前置、因果和应答方，各项的字段同计划字段一览里的 block_context；各项的引文写 locator：
  preconditions: 列表，每项：
    对象；可带其它键
  causal_links: 列表，每项：
    对象；可带其它键
  responders: 列表，每项：
    对象；可带其它键
criteria: 列表 — 作者没有写出字面的期望由编写模型自己定的检查点；字段同计划字段一览里的 criteria，引文写 locator，scope_root 由程序填，每项：
  id*: string（非空）
  expectation*: string（非空）
  locator*: 引文的位置（写法见文末）
  kind*: "literal" | "count" | "capture_relation"
  operator*: string（非空）
  literal: string（非空）
  count: integer（1..）
  relation: string（非空）
  rationale*: string（非空）
obligations: 列表 — 同计划字段一览里的 obligations，每项：
  对象；可带其它键

## 引文的位置
下列之一 — 引文的位置：程序按它逐字切出原文，计划里不抄引文的文字。两种写法：引用加可选的行范围和字符范围，或重组记录里原句的 id 加可选的字符范围
  · 形状 1：对象：
    reference*: string（非空） — 本次运行冻结的资料里的引用：items/<n>.json 里期望节点和原句的引用，或简报和 cmd-lookup.ts 输出里的 tree: 引用
    line_range: 列表（至少 2 项，至多 2 项），每项 integer（1..） — [起, 止]：只取引用原文的第几行到第几行，从 1 数，含两端
    span: 列表（至少 2 项，至多 2 项），每项 integer（0..） — [起, 止]：再只取其中第几个字符到第几个字符，从 0 数，含起不含止
  · 形状 2：对象：
    atom_id*: string（非空） — 这条用例的原句的 id（items/<n>.json 的 atoms 里的 id，如 a2）
    span: 同 quoteLocator（形状 1）.span
