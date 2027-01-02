#!/bin/bash
# طفرات WL-789 (XIR-011 وXIR-012): كلُّ طفرةٍ على نسخةٍ مؤقّتةٍ معزولة ثمّ تُشغَّلُ اختباراتُ الانحدار.
set -u
SRC=${SRC:-$(git rev-parse --show-toplevel)}
W=$(mktemp -d /tmp/xir-mut-XXXX)
cp -r $SRC/scripts $SRC/tests $SRC/config $SRC/package.json $W/ ; ln -s $SRC/node_modules $W/node_modules
mkdir -p $W/docs/external-review/reports
cp $SRC/docs/external-review/reports/M11.05-round-7-model-council-report-*.md $W/docs/external-review/reports/
T="tests/tooling/scan-xir-regressions.test.mjs tests/tooling/pinned-evidence.test.mjs tests/tooling/scan-secrets.test.mjs tests/tooling/scan-private-keys.test.mjs"
run() { # name file perl-expr
  cp $SRC/$2 $W/$2
  perl -0pi -e "$3" $W/$2
  if cmp -s $SRC/$2 $W/$2; then echo "NOAPPLY $1"; return; fi
  out=$(cd $W && node --test $T 2>&1 | grep -E '^# fail')
  f=${out##* }; [ "$f" != "0" ] && echo "KILLED  $1 ($out)" || echo "SURVIVED $1"
  cp $SRC/$2 $W/$2
}
S=scripts/scan-secrets.mjs; K=scripts/scan-private-keys.mjs; E=scripts/lib/scan-evidence.mjs
R=docs/external-review/reports/M11.05-round-7-model-council-report-gpt-6-1-sol.md
run M21-secrets-trust-ext   $S 's/if \(skipFiles\.has\(rel\)\) continue;/if (skipFiles.has(rel) || BINARY_EXT.has(ext)) continue;/'
run M22-keys-trust-ext      $K 's/let fileFindings = scanTextForKeys/if (SKIP_EXT.has(ext)) continue;\n    let fileFindings = scanTextForKeys/'
run M23-magic-always-true   $E 's/if \(!sigs\) return false;/if (!sigs) return false;\n  return true;/'
run M24-pin-no-sha-check    $E 's/if \(sha256Hex\(buffer\) !== entry\.sha256\) return findings;//'
run M25-pin-allow-whole-file $E 's/return findings\.filter\(\(f\) => !allowed\.some\(\(a\) => a\.line === f\.line && a\.id === f\.id\)\);/return allowed.length > 0 ? [] : findings;/'
run M26-pinned-report-1-byte $R 's/SMTP_HOST/SMTP_HOSt/'
run M27-secrets-no-pinned   $S 's/findings\.push\(\.\.\.applyPinnedAllowances\(fileFindings, rel, read\.buffer, pinned, .secrets.\)\);/findings.push(...fileFindings);/'
run M28-secrets-structural-none $S "s/new Set\(\['PRIVATE_KEY_BLOCK'\]\)/new Set([])/"
run M29-keys-structural-none $K "s/new Set\(\['PEM_PRIVATE_KEY', 'PGP_PRIVATE_KEY_BLOCK', 'OPENSSH_PRIVATE_KEY'\]\)/new Set([])/"
run M16b-nul-skip-secrets  $S 's/    let fileFindings = scanText\(read/    if (read.buffer.includes(0)) continue;\n    let fileFindings = scanText(read/'
rm -rf $W
