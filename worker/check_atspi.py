"""Quick smoke test to verify AT-SPI2 access on the live KDE Plasma session."""

import gi

gi.require_version("Atspi", "2.0")
from gi.repository import Atspi


def main() -> None:
    desktop = Atspi.get_desktop(0)
    count = desktop.get_child_count()
    print(f"AT-SPI2 desktop children: {count}")
    for i in range(count):
        app = desktop.get_child_at_index(i)
        if app is not None:
            print(f"  [{i}] {app.get_name()!r} (children={app.get_child_count()})")


if __name__ == "__main__":
    main()
