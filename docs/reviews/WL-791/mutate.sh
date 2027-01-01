#!/bin/bash
# طفرات WL-791 (متابعةُ XIR-012 بعدَ مراجعةِ XIR-3): كلُّ طفرةٍ على نسخةٍ مؤقّتةٍ معزولة ثمّ تُشغَّلُ اختباراتُ الانحدار.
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
S=scripts/scan-secrets.mjs; E=scripts/lib/scan-evidence.mjs
run M30-structural-pem-only   $S "s/export const STRUCTURAL_IDS = new Set\\(\\[[^\\]]*\\]\\)/export const STRUCTURAL_IDS = new Set(['PRIVATE_KEY_BLOCK'])/s"
run M31-MB-short-is-genuine   $E 's/if \(buffer\.length < at \+ bytes\.length\) return false;/if (buffer.length < at + bytes.length) return true;/'
run M32-MC-pin-by-basename    $E "s/pinned\.find\(\(p\) => p\.path === rel\)/pinned.find((p) => p.path.split('\\/').pop() === rel.split('\\/').pop())/"
run M33-drop-aws-key-id       $S "s/  'AWS_ACCESS_KEY_ID',\n//"
run M34-drop-jwt              $S "s/  'JWT',\n//"
run M28b-structural-none     $S "s/export const STRUCTURAL_IDS = new Set\\(\\[[^\\]]*\\]\\)/export const STRUCTURAL_IDS = new Set([])/s"
rm -rf $W
