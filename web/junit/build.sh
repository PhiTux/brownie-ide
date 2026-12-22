#!/bin/sh
# Makes static/junit/brownie-tests.jar. Needs a JDK 21 or newer.
set -e
cd "$(dirname "$0")"
classes=$(mktemp -d)
javac --release 21 -cp "../static/junit/*" -d "$classes" brownie/tests/Runner.java
jar --create --file ../static/junit/brownie-tests.jar --date=2026-01-01T00:00:00Z -C "$classes" .
rm -r "$classes"
