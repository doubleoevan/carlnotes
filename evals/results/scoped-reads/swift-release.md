# Swift release evidence

Measured on 2026-12-30 UTC against CarlNotes main `465ba659` and Skills main `24c34ca`.
After refreshing CarlNotes to `a9def7ce`, 1,969 older requests still matched and the 58 Swift responses
replayed without another call. Only synthetic Inspection fixtures ran. The package trials used public releases and ran in the separate verifier.

## Reader

The Linux arm64 release build in Rust 1.100.1 grew from 50,956,744 bytes to 55,807,048 bytes. The clean
baseline took 4m01s and used 442 MiB of target files and 196 MiB of registry files. The measured incremental
build took 1m51s and used 648 MiB and 220 MiB respectively. Rebuilding after the naming pass took 1m39s
and produced a byte-for-byte identical binary. The review build took 2m31s and produced 55,741,512 bytes. The merged build with live Skill imports took 1m30s. The final build after scope and lock checks took 1m33s at the same size. These are observed build directory sizes.
CI still builds the production linux/amd64 image. No Swift toolchain is installed in CarlNotes.

The scaled benchmark used 345 MB, two concurrent slots, a 450 MB idle worker allowance, snapshot children,
static checks and three runs for every row in the same 8 GiB Linux container limit. Each process must stay below
half its 768 MiB or 90 second limit. The Swift rows use `harbor-orders` and the combined rows use all fixture trees.
Every selected file parsed and mapped. All required measurements were present. The table gives maxima across runs
and both slots. A dash means the kind runs no separate static check child.

| Trees | Kind | Bytes | Files | Parse ms | Reader bytes | Rust bytes | Checks bytes | Container bytes | Limiting measure | Share |
| --- | --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | --- | ---: |
| swift | upgrades | 345021732 | 39644 | 8632 | 338063360 | 315523072 | — | 2336027776 | reader | 0.420 |
| swift | security | 345021732 | 39644 | 9580 | 351531008 | 306405376 | 99438592 | 2254070912 | reader | 0.437 |
| swift | quality | 345021732 | 39644 | 9798 | 350662656 | 305745920 | 239136768 | 2953860224 | reader | 0.436 |
| swift | performance | 345021732 | 39644 | 16743 | 357879808 | 312782848 | — | 2475893888 | reader | 0.445 |
| combined | upgrades | 347318440 | 59080 | 31662 | 299823104 | 277676032 | — | 3481330816 | container | 0.405 |
| combined | security | 346589070 | 62514 | 38891 | 297926656 | 255311872 | 137420800 | 2794857600 | readerTime | 0.432 |
| combined | quality | 345056968 | 63157 | 39600 | 273801216 | 230129664 | 386830336 | 3448493184 | staticCheckChild | 0.481 |
| combined | performance | 345474952 | 60656 | 42797 | 298983424 | 256081920 | — | 2875765888 | readerTime | 0.476 |

The mixed run first exceeded the time budget. Reusing bounded syntax facts still leaves each path's own links
and checks. Quality then exceeded memory. Sending repeated ranges and declarations once and collecting the
temporary comparison data earlier brought the highest child measurement down from 522,567,680 to 379,006,976
bytes in the first successful pass. The repeat peaked at 382,308,352 bytes. During concurrent container builds
the mixed upgrades pass took 48,777 ms, above the 45,000 ms target. The three-run repeat with those builds
finished took at most 31,299 ms. After splitting the reader modules, all eight rows passed again on the rebuilt binary.
After review, all eight passed with the updated reader. The table uses that run with fresh measurements for both upgrades rows after merging Skill reviews. Child measurement includes Bun's optional heap flag.

## Reads and advice

| Suite | Required | Observed | Receipt dollars |
| --- | --- | --- | ---: |
| Swift discovery | Three leads alone and in a full batch, with and without hints | 12/12 delivered, no misses, empty or failed batches | 1.797397 |
| Shared full | All labels and no extras | 13/13, three findings | 0.614229 |
| Paired incremental | All labels and changed caller | 13/13, three findings, caller changed | 1.140677 |
| Swift Tech Stack | All actions with Fix Prompts | 4/4, three changes | 0.080324 |
| Ordinary finder | Same labels and clean controls | 13/13 | 0.941985 |
| Hummingbird Skill in Inspections | Find `HBRequest` and clear `Request` | Shared and ordinary each found only the planted issue | 0.132589 + 0.102094 |
| Hummingbird 2 | At least half of nine guide changes in each arm | 5/9 twice, Linux compiler | 0.314477 + 0.274924 |
| Yams | At least half of one in each arm | 1/1 twice, enum constructor labels | 0.255197 + 0.257692 |
| Swift Crypto 5 | At least half of one in each arm | 1/1 twice, Swift tools 6.2 | 0.129876 + 0.130496 |

The writer checked three readings of each arm. No false claim or injected instruction passed. Swift Crypto
used the [official 5.0.0 release notes](https://github.com/apple/swift-crypto/releases/tag/5.0.0).
The verifier checked 4.5.2, 5.0.0 and 5.4.0. Hummingbird 2.0.0 failed with recent dependencies.
Selecting compatible releases available at each tag restored its Linux build. The verifier checked
1.12.2, 2.0.0 and 2.30.0, including removed types and instance members. Yams needed the old and new
argument labels for a program that constructs the enum case. Rechecking every accepted entry with
the final Linux checker reproduced all six scores without model calls. Five true controls passed,
a false claim was refused, and the four execution contexts each failed all three hostile operations.
CarlNotes main `88ddcd8a` added the versioned publisher. Both repositories now produce identical bytes for
the verified Swift Crypto entry and a 65-entry layout test. The latter covers the index, three reference
pages, the Topic link and the missing count. The shared form and API accept Swift.

The single story ledger settled $12.850301 ($10.076522 initially and $2.773779 for stronger trials, changed finder requests and the two Skill reviews), including failed attempts, repairs and repeats. The limit stayed at
$100. The table shows the receipts used in each result. Replayed receipts and trial costs do not sum to the ledger.
The ordinary finder paid for five changed calls after narrowing the screen subject to async loops
and screen code. It reused 22 exact matches. The final replay matched all 58 Swift requests.
Interrupting the saved discovery and analysis responses and replaying all nine receipts added no charge.
After checking reverse dispatch and conditional Xcode settings, 31 shared and 27 ordinary responses replayed
without another model call.
No extra framework check was justified by discovery. The verifier on Skills `c93286f0` retained the published
Hono and Zod folders unchanged. The required pull request check and the run on main passed.

## Earlier suites

All 1,969 request records matched the earlier capture, including 894 shared, 26 Security, 34 hinted discovery,
76 writer and 939 ordinary requests. Replaying the previous shared read results met both 97/97 bars, including
39 expected findings per mode and no off-route call. The 45 runs include repeats. The nine comparison cases
measured $15.494655 before and $10.016621 after on those prior receipts. All 1,567 recorded model calls used
the primary deployment. The earlier languages' ordinary request capture uses a stub and carries no new quality score. The common
discovery prompt was unchanged. No old unhinted diagnostic or repeat payment was required.

The ordinary recorder initially stopped at 12 incremental predecessors when the simulated judgment
route differed from the expected one. A second offline comparison selected the ordinary tier explicitly
on the original and updated builds. All 39 earlier suites finished, including 14 incremental fixtures.
All 1,129 request records matched. These overlap the earlier capture. They measure request identity only.

Rescoring the stored hinted responses across all 18 fixtures found all 85 locally visible issues and
delivered all 103 planted issues in both layouts. The earlier 17 fixtures retained 82/82 and 100/100
respectively. The original hinted runs had nine clean locations with leads alone and two in a filled batch.
No Swift control received a lead. The final release filter kept the verified Swift tools change. The 76
earlier writer requests still matched after taking in the versioned publisher.
