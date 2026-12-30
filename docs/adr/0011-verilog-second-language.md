# 0011. Verilog is the second language

Date: 2026-12-30. Status: accepted by the owner, 2026-12-30.

**Context.** Phase 10 would have picked the second language from AIDev's language mix, most likely
Python. A trial (`study/verilog-spike/`) planted 240 bugs in five open source Verilog projects. Their
testbenches missed 130, and 91 of those got a proven test without any model.

**Options.**

1. Python: far more users and pull requests. Most generated tests would still need a model, because
   inputs can be any object, and the field already has mutation tools.
2. Verilog: a much smaller audience. A module has a fixed list of inputs and a clock, so random
   simulation can find a failing input and turn it into a test on its own.

**Decision.** Verilog. Python moves to "pick by demand" (plan section 20).

**Consequences.** Fewer possible users, in exchange for something few tools offer them: a proven
testbench on every pull request. Axiom is close, for cocotb projects only, so the claim is limited to
plain Verilog testbenches. If phase V6 does not prove half of the missed bugs that are not
harmless, after at most one rerun, Verilog is not released.
