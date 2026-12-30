#!/bin/sh
# Makes static/jvm/brownie-input.jar. Needs a JDK, 8 or newer.
set -e
cd "$(dirname "$0")"
classes=$(mktemp -d)
javac -source 8 -target 8 -d "$classes" browserjvm/session/UserInput.java
jar cf ../static/jvm/brownie-input.jar -C "$classes" .
rm -r "$classes"
