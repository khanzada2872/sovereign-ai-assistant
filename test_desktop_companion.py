import shutil
import subprocess
import tempfile
import unittest
from pathlib import Path

from desktop_companion import run_approved_action


ROOT = Path(__file__).resolve().parent


class DesktopCompanionTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.temp = tempfile.TemporaryDirectory()
        cls.policy_binary = Path(cls.temp.name) / "device-policy"
        subprocess.run(
            [
                shutil.which("c++") or "c++",
                "-std=c++17",
                "-Wall",
                "-Wextra",
                "-pedantic",
                str(ROOT / "device_policy.cpp"),
                "-o",
                str(cls.policy_binary),
            ],
            check=True,
            capture_output=True,
            text=True,
        )

    @classmethod
    def tearDownClass(cls):
        cls.temp.cleanup()

    def test_native_policy_rejects_non_allowlisted_actions(self):
        result = subprocess.run(
            [str(self.policy_binary), "run_shell"],
            check=False,
            capture_output=True,
            text=True,
        )
        self.assertEqual(result.returncode, 2)
        self.assertIn("not allowlisted", result.stderr)

    def test_cancellation_does_not_launch_anything(self):
        launches = []
        approved = run_approved_action(
            "open_home_folder",
            self.policy_binary,
            approval_reader=lambda _prompt: "no",
            launcher=lambda *args, **kwargs: launches.append((args, kwargs)),
            opener="/usr/bin/xdg-open",
            home=Path("/home/test-user"),
        )
        self.assertFalse(approved)
        self.assertEqual(launches, [])

    def test_approved_action_launches_only_the_fixed_home_folder_target(self):
        launches = []
        approved = run_approved_action(
            "open_home_folder",
            self.policy_binary,
            approval_reader=lambda _prompt: "yes",
            launcher=lambda *args, **kwargs: launches.append((args, kwargs)),
            opener="/usr/bin/xdg-open",
            home=Path("/home/test-user"),
        )
        self.assertTrue(approved)
        self.assertEqual(
            launches,
            [((["/usr/bin/xdg-open", "/home/test-user"],), {"close_fds": True})],
        )


if __name__ == "__main__":
    unittest.main()
