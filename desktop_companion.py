#!/usr/bin/env python3
"""Explicitly confirmed launcher for the C++-allowlisted desktop action."""

import argparse
import shutil
import subprocess
import sys
from pathlib import Path


ROOT = Path(__file__).resolve().parent
ACTION_DESCRIPTION = {"open_home_folder": "open your home folder in the file manager"}


def run_approved_action(
    action,
    policy_binary,
    approval_reader=input,
    launcher=subprocess.Popen,
    opener=None,
    home=None,
):
    policy = subprocess.run(
        [str(policy_binary), action],
        capture_output=True,
        check=False,
        text=True,
    )
    if policy.returncode != 0 or policy.stdout.strip() != f"allowed:{action}":
        raise PermissionError("The native policy gate denied this action.")
    if action not in ACTION_DESCRIPTION:
        raise PermissionError("The requested action is not available in this companion.")

    answer = approval_reader(
        f"Approve action to {ACTION_DESCRIPTION[action]}? Type yes to continue: "
    )
    if answer.strip().casefold() != "yes":
        return False

    executable = opener or shutil.which("xdg-open")
    if not executable:
        raise RuntimeError("xdg-open is not installed; no action was taken.")
    launcher([executable, str(home or Path.home())], close_fds=True)
    return True


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--action", required=True, choices=sorted(ACTION_DESCRIPTION))
    args = parser.parse_args()
    policy_binary = ROOT / ".build" / "device-policy"
    try:
        if run_approved_action(args.action, policy_binary):
            print("Approved action launched.")
        else:
            print("Cancelled; nothing was opened.")
    except (OSError, PermissionError, RuntimeError) as error:
        print(f"Could not run the desktop action: {error}", file=sys.stderr)
        return 1
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
