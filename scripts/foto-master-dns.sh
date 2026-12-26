#!/usr/bin/env bash
# DNS records that connect galleries.magicmirrorrentalservices.com to Foto Master Cloud (white label).
# Adds four CNAMEs (DNS only) and adds SendGrid to the existing SPF record. Idempotent.
# Never touches _dmarc, MX, or gallery. (past events on BoothGallery).
# Foto Master shows its own SPF and DMARC rows: do not add them as extra records, a domain may have only one of each.
set -uo pipefail
DOMAIN=magicmirrorrentalservices.com
API=https://api.cloudflare.com/client/v4
OUT=${GITHUB_STEP_SUMMARY:-/dev/null}
cf() { curl -sS -X "$1" "$API$2" -H "Authorization: Bearer $CLOUDFLARE_API_TOKEN" -H "Content-Type: application/json" ${3:+--data "$3"}; }
note() { echo "$1" | tee -a "$OUT"; }
fail=0
ZONE=$(cf GET "/zones?name=$DOMAIN" | jq -r '.result[0].id // empty')
[ -n "$ZONE" ] || { note "zone not found"; exit 1; }

cname() { # name target
  local f="$1.$DOMAIN" ex r
  ex=$(cf GET "/zones/$ZONE/dns_records?name=$f")
  jq -e .success <<<"$ex" >/dev/null || { note "- FAILED to read $f"; fail=1; return; }
  if [ "$(jq '.result | length' <<<"$ex")" -gt 0 ]; then
    if jq -e --arg c "$2" '.result | length==1 and .[0].type=="CNAME" and .[0].content==$c and .[0].proxied==false' <<<"$ex" >/dev/null; then note "- exists: $f"
    else note "- FAILED: $f has a different record, not overwriting: $(jq -c '[.result[]|{type,content,proxied}]' <<<"$ex")"; fail=1; fi
    return
  fi
  r=$(cf POST "/zones/$ZONE/dns_records" "$(jq -nc --arg n "$f" --arg c "$2" '{type:"CNAME",name:$n,content:$c,ttl:1,proxied:false}')")
  if jq -e .success <<<"$r" >/dev/null; then note "- added: $f -> $2"; else note "- FAILED $f: $(jq -c .errors <<<"$r")"; fail=1; fi
}
cname galleries cloud.fotomaster.com
cname em5530 u6604100.wl101.sendgrid.net
cname fmc._domainkey fmc.domainkey.u6604100.wl101.sendgrid.net
cname fmc2._domainkey fmc2.domainkey.u6604100.wl101.sendgrid.net

spf=$(cf GET "/zones/$ZONE/dns_records?type=TXT&name=$DOMAIN" | jq -c '[.result[]? | select(.content | test("v=spf1"))]')
old=$(jq -r '.[0].content // empty' <<<"$spf" | tr -d '"')
if [ "$(jq length <<<"$spf")" != 1 ]; then note "- FAILED: expected exactly one SPF record"; fail=1
elif [[ "$old" == *include:sendgrid.net* ]]; then note "- exists: SPF already includes SendGrid"
elif [ "$old" != "v=spf1 include:_spf.google.com ~all" ]; then note "- FAILED: unexpected SPF, left alone: $old"; fail=1
else
  new='"v=spf1 include:_spf.google.com include:sendgrid.net ~all"'
  r=$(cf PATCH "/zones/$ZONE/dns_records/$(jq -r '.[0].id' <<<"$spf")" "$(jq -nc --arg c "$new" '{content:$c}')")
  if jq -e .success <<<"$r" >/dev/null; then note "- SPF: $old => $new"; else note "- FAILED SPF: $(jq -c .errors <<<"$r")"; fail=1; fi
fi

NS=$(dig +short NS $DOMAIN | head -1)
sleep 5
for q in "CNAME galleries.$DOMAIN" "CNAME em5530.$DOMAIN" "CNAME fmc._domainkey.$DOMAIN" "CNAME fmc2._domainkey.$DOMAIN" "TXT $DOMAIN" "TXT _dmarc.$DOMAIN" "MX $DOMAIN" "A gallery.$DOMAIN"; do
  set -- $q; note "- check $1 $2: $(dig +short @"$NS" "$2" "$1" | tr '\n' ' ')"
done
exit $fail
