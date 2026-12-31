#!/usr/bin/env bash
# Creates a free server on Oracle Cloud that runs openptcg. Running it again continues where it stopped, and never makes a second server.
# Usage: bash deploy/oracle/create.sh <domain> <file with your public SSH key>
# Optional: CPUS (1) and MEMORY in GB (2), see README.md in this folder before you raise them. SKIP_LIMIT_KEY, for testing every release completely.
set -euo pipefail
domain="${1:?Give the domain, such as api.example.com}" key="${2:?Give the file with your public SSH key}"
cpus="${CPUS:-1}" memory="${MEMORY:-2}" skip_key="${SKIP_LIMIT_KEY:-}" name=openptcg
[[ "$domain" =~ ^[a-z0-9.-]+$ ]] || { echo "Not a domain: $domain"; exit 1; }
[[ "$cpus" =~ ^[12]$ && "$memory" =~ ^([1-9]|1[0-2])$ ]] || { echo 'Only 1 or 2 CPUs and 1 to 12 GB of memory are free.'; exit 1; }
[[ "$skip_key" =~ ^([A-Za-z0-9]{32,})?$ ]] || { echo "SKIP_LIMIT_KEY must be at least 32 letters and numbers."; exit 1; }
[[ "$(cat "$key")" =~ ^(ssh|ecdsa)- ]] || { echo "Not a public SSH key: $key"; exit 1; }

# The first match's ID, or nothing.
ask() { oci "$@" --raw-output 2> >(grep -v 'Query returned empty result' >&2) | tr -d '\r'; }

account="$(ask iam availability-domain list --query 'data[0]."compartment-id"')"
[ -n "$account" ] || { echo 'Sign in first: oci session authenticate'; exit 1; }

find_server() { ask compute instance list -c "$account" --display-name $name --all --query "data[?\"lifecycle-state\"!='TERMINATED' && \"lifecycle-state\"!='TERMINATING'].id | [0]"; }
server="$(find_server)"

if [ -z "$server" ]; then
  network="$(ask network vcn list -c "$account" --display-name $name --lifecycle-state AVAILABLE --query 'data[0].id')"
  [ -n "$network" ] || network="$(ask network vcn create -c "$account" --display-name $name --cidr-block 10.0.0.0/16 --wait-for-state AVAILABLE --query data.id)"
  gateway="$(ask network internet-gateway list -c "$account" --vcn-id "$network" --query 'data[0].id')"
  [ -n "$gateway" ] || gateway="$(ask network internet-gateway create -c "$account" --vcn-id "$network" --display-name $name --is-enabled true --wait-for-state AVAILABLE --query data.id)"
  routes="$(ask network vcn get --vcn-id "$network" --query 'data."default-route-table-id"')"
  ask network route-table update --rt-id "$routes" --force --route-rules "[{\"destination\":\"0.0.0.0/0\",\"destinationType\":\"CIDR_BLOCK\",\"networkEntityId\":\"$gateway\"}]" --query data.id >/dev/null
  # Open to everybody: SSH (only with your key), http and https. The last rule lets the network report packets that are too large.
  open() { echo "{\"protocol\":\"$1\",\"source\":\"0.0.0.0/0\",\"$2Options\":{\"destinationPortRange\":{\"min\":$3,\"max\":$3}}}"; }
  firewall="$(ask network vcn get --vcn-id "$network" --query 'data."default-security-list-id"')"
  ask network security-list update --security-list-id "$firewall" --force --ingress-security-rules "[$(open 6 tcp 22),$(open 6 tcp 80),$(open 6 tcp 443),$(open 17 udp 443),{\"protocol\":\"1\",\"source\":\"0.0.0.0/0\",\"icmpOptions\":{\"type\":3,\"code\":4}}]" --query data.id >/dev/null
  subnet="$(ask network subnet list -c "$account" --vcn-id "$network" --lifecycle-state AVAILABLE --query 'data[0].id')"
  [ -n "$subnet" ] || subnet="$(ask network subnet create -c "$account" --vcn-id "$network" --display-name $name --cidr-block 10.0.0.0/24 --wait-for-state AVAILABLE --query data.id)"

  shape=VM.Standard.A1.Flex
  image="$(ask compute image list -c "$account" --operating-system 'Canonical Ubuntu' --operating-system-version 24.04 --shape $shape --sort-by TIMECREATED --query 'data[0].id')"
  [ -n "$image" ] || { echo 'Oracle offers no Ubuntu 24.04 image for this kind of server.'; exit 1; }
  setup="$(mktemp)" errors="$(mktemp)"
  trap 'rm -f "$setup" "$errors"' EXIT
  settings="$(<"$(dirname "$0")/server.yaml")"
  settings="${settings//SKIP_LIMIT_KEY_HERE/$skip_key}"
  echo "${settings//DOMAIN_HERE/$domain}" > "$setup"

  for place in $(ask iam availability-domain list --query 'join(`" "`, data[].name)'); do
    echo "Asking for a server in $place."
    if oci compute instance launch -c "$account" --availability-domain "$place" --display-name $name --subnet-id "$subnet" --image-id "$image" \
      --shape $shape --shape-config "{\"ocpus\":$cpus,\"memoryInGBs\":$memory}" --boot-volume-size-in-gbs 50 --assign-public-ip true \
      --ssh-authorized-keys-file "$key" --user-data-file "$setup" >/dev/null 2>"$errors"; then break; fi
    # Full is normal for free servers, so the next place is tried.
    if grep -qi 'out of host capacity' "$errors"; then continue; fi
    cat "$errors"
    # Without an answer, the server may still be on its way. Asking elsewhere could make a second one.
    grep -qiE 'timed out|connection|"status": (429|5[0-9][0-9])' "$errors" || exit 1
    echo 'Oracle did not answer properly. Run this again in a few minutes.'
    exit 2
  done
  server="$(find_server)"
  [ -n "$server" ] || { echo 'Oracle has no free server left right now. Run this again later. Nothing is lost.'; exit 2; }
fi

echo 'Waiting for the server to start.'
for _ in {1..60}; do
  address="$(ask compute instance list-vnics --instance-id "$server" --query 'data[0]."public-ip"' || true)"
  [ -z "$address" ] || break
  sleep "${PAUSE:-5}"
done
[ -n "$address" ] || { echo 'The server has no address yet. Run this again in a few minutes.'; exit 1; }
echo "Your server: $address"
echo "Now add a DNS record: type A, name $domain, address $address, without a proxy."
