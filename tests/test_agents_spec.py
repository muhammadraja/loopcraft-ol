import json
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent


class AgentsAndDefaultsTests(unittest.TestCase):
    def test_neutral_agents_and_defaults(self):
        agents = json.loads((ROOT / "defaults" / "agents.json").read_text(encoding="utf-8")).get("agents", [])
        self.assertEqual(len(agents), 6)
        profiles = json.loads((ROOT / "defaults" / "profiles.json").read_text(encoding="utf-8"))
        self.assertEqual(profiles["default_profile"], "governed")
        board = json.loads((ROOT / "defaults" / "board.json").read_text(encoding="utf-8"))
        self.assertEqual([c["title"] for c in board["columns"]], ["Backlog", "Ready for Development", "In Progress", "In Review", "Complete"])
        kernel = (ROOT / "skills" / "loopcraft" / "SKILL.md").read_text(encoding="utf-8")
        self.assertNotIn("@agent-", kernel)
        self.assertLess(len(kernel.encode("utf-8")), 3100)


if __name__ == "__main__":
    unittest.main()
