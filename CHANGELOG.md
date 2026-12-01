# Changelog

## 0.1.1

- The macOS sandbox lets Apple's command line tools, such as `/usr/bin/git`, keep their cache in your temporary folder. They printed "couldn't create cache file … Operation not permitted" on every call before; nothing else in that folder can be written.
- The sandbox runtime is 0.0.83 and `unbash` 6.0.5; `node-forge` 1.4.4, which the sandbox runtime uses, fixes a security issue.
- Tested with Pi 1.7.0.

## 0.1.0

First public release: the permissions, super-footer, pi-notifier and copy-shortcut extensions, on npm as `pi-lot-pack` and as one package for each extension. pi-notifier comes with 28 sounds of its own, and each event's sound can be chosen on its settings page.
