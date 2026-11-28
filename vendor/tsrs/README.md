# tsrs.wasm

[tsrs](https://github.com/oxc-project/tsrs) `v7.1.0-beta.tsrs5` (the `@tsrs/wasm` version in
package.json), built with an 8 MiB shadow stack instead of the published 80 MiB. A fresh instance
of the published module takes 80 MiB before it checks anything, which leaves too little of a
Durable Object's 128 MB; Stitch's apps use at most ~132 KiB of stack (measured on real apps).

Rebuild it when `@tsrs/wasm` is upgraded, from a checkout of the matching tag:

```sh
brew install binaryen
rustup toolchain install "$(sed -n 's/^channel = "\(.*\)"/\1/p' rust-toolchain.toml)" --profile minimal
rustup target add wasm32-wasip1
TSRS_WASM_STACK_SIZE=8388608 tools/wasm/build.sh   # writes npm/tsrs-wasm/tsrs.wasm
```
