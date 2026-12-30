#!/bin/sh
# Makes static/jvm/brownie-input.jar. Needs a JDK, 21 or newer.
set -e
cd "$(dirname "$0")"
classes=$(mktemp -d)
javac --release 21 -d "$classes" browserjvm/session/*.java
jar cf ../static/jvm/brownie-input.jar -C "$classes" .
rm -r "$classes"
