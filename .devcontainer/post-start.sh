#!/usr/bin/env bash
# إعلانٌ عندَ كلِّ إقلاعٍ لحاويةِ التطوير (‏WL-794): أيُّ قاعدةٍ تُشيرُ إليها `DATABASE_URL`؟
# لا يطبعُ الوصلةَ ولا جزءاً منها (‏قد تكونُ سرّاً) — يطبعُ «محلّيّة» أو «خارجيّة» وحدَها.
set -u
if [ "${DATABASE_URL:-}" = "${XUUX_LOCAL_DATABASE_URL:-}" ]; then
  echo "DATABASE_URL: قاعدةُ compose المحلّيّة (‏127.0.0.1:5432)."
elif [ -n "${DATABASE_URL:-}" ]; then
  echo "DATABASE_URL: قاعدةٌ خارجيّة (‏سرُّ Codespaces — قاعدةُ التطوير). الاختباراتُ لا تستعملُها:"
  echo "  شغِّلْ الحزمةَ بـ «bash .devcontainer/run-tests.sh» فتُقاسُ على القاعدةِ المحلّيّةِ المعزولة."
else
  echo "DATABASE_URL غيرُ مضبوطة في هذه الجلسة."
fi
exit 0
