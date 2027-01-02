#!/bin/bash
# يطبّق كل طفرة على نسخة مؤقتة معزولة ويشغّل اختبارات الانحدار.
set -u
SRC=${SRC:-$(git rev-parse --show-toplevel)}
W=$(mktemp -d /tmp/xir-mut-XXXX)
cp -r $SRC/scripts $SRC/tests $SRC/package.json $W/ ; ln -s $SRC/node_modules $W/node_modules
run() { # name file perl-expr
  cp $SRC/$2 $W/$2
  perl -0pi -e "$3" $W/$2
  if cmp -s $SRC/$2 $W/$2; then echo "NOAPPLY $1"; return; fi
  out=$(cd $W && node --test tests/tooling/scan-xir-regressions.test.mjs tests/tooling/scan-secrets.test.mjs tests/tooling/scan-private-keys.test.mjs 2>&1 | grep -E '^# fail')
  f=${out##* }; [ "$f" != "0" ] && echo "KILLED  $1 ($out)" || echo "SURVIVED $1"
  cp $SRC/$2 $W/$2
}
S=scripts/scan-secrets.mjs; K=scripts/scan-private-keys.mjs
run M01-skip-by-name     $S 's/if \(skip\.has\(label\(full\)\)\)/if (skip.has(e.name))/'
run M02-secrets-skipfile-basename $S 's/skipFiles\.has\(rel\)/skipFiles.has(basename(file)) || skipFiles.has("scan-secrets.mjs".replace("x",basename(file)))/'
run M03-keys-skipfile-basename $K 's/if \(skipFiles\.has\(rel\)\) continue;/if ([...skipFiles].some((s) => basename(s) === basename(file))) continue;/'
run M04-size-2MiB        $S 's/64 \* 1024 \* 1024/2 * 1024 * 1024/'
run M05-drop-unscanned-secrets $S 's/  findings\.push\(\.\.\.unscannedFindings\(unscanned\)\);\n//'
run M06-drop-unscanned-keys $K 's/for \(const f of unscannedFindings\(unscanned\)\) findings\.push\(\{ \.\.\.f, severity: .error. \}\);//'
run M07-readdir-silent   $S 's/unscanned\.push\(\{ path: label\(dir\), reason: `مجلد غير مقروء \(\$\{codeOf\(error\)\}\)` \}\);//'
run M08-root-file-empty  $S 's/if \(rootStat\.isFile\(\)\) return \{ files: \[root\], unscanned \};/if (rootStat.isFile()) return { files: [], unscanned };/'
run M09-der-null         $K 's/if \(ok\) return sig\.id;/if (ok) return null;/'
run M10-no-der-ext       $K "s/  '.der',\n//"
run M11-secrets-wordb    $S 's/\(\?<!\[A-Za-z0-9\]\)\(\?:secret/\\\\b(?:secret/'
run M12-keys-wordb       $K 's/\(\?<!\[A-Za-z0-9\]\)\(\?:private_/\\\\b(?:private_/'
run M13-keys-case        $K "s/\{40,\}\[\x27\"\]\/i,/{40,}[\x27\"]\/,/"
run M14-pgp-secrets      $S 's/ PRIVATE KEY\(\?: BLOCK\)\?-----/ PRIVATE KEY-----/'
run M15-pgp-keys         $K 's/re: new RegExp\(`\$\{B\} PGP \$\{PGP_PK\}`\)/re: new RegExp(`\$\{B\} PGP-NEVER`)/'
run M16-nul-skip-secrets $S 's/findings\.push\(\.\.\.scanText\(read\.buffer\.toString/if (read.buffer.includes(0)) continue;\n    findings.push(...scanText(read.buffer.toString/'
run M17-nul-skip-keys    $K 's/const der = findDerPrivateKey\(read\.buffer\);/if (read.buffer.includes(0)) continue;\n    const der = findDerPrivateKey(read.buffer);/'
run M18-symlink-ignored  $S 's/\} else if \(e\.isSymbolicLink\(\)\) \{/} else if (false) {/'
run M19-runtime-skip     $K 's/skipDirs: repo \? REPO_SKIP_DIRS : \[\]/skipDirs: REPO_SKIP_DIRS/'
run M20-lookahead-drop   $S 's/key\[_-\]\?seed\)\(\?!\[A-Za-z0-9\]\)/key[_-]?seed)/'
rm -rf $W
