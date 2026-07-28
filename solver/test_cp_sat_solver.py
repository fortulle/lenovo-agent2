import unittest
from types import SimpleNamespace
from unittest.mock import patch

from solver.cp_sat_solver import solve_problem


def problem(**request_overrides):
    request = {
        "id": "PY-SOLVER",
        "count": 1,
        "u_size": 2,
        "rated_power_w": 100,
        "weight_kg": 10,
        "network_ports": 1,
        "replica_group": None,
    }
    request.update(request_overrides)
    racks = [
        {
            "id": "CAB-01",
            "source_id": "SRC-A",
            "network_switch_id": "SW-A",
            "design_power_w": 1000,
            "current_power_w": 0,
            "remaining_power_w": 1000,
            "remaining_weight_kg": 100,
            "remaining_ports": 10,
            "activated": True,
        },
        {
            "id": "CAB-02",
            "source_id": "SRC-B",
            "network_switch_id": "SW-B",
            "design_power_w": 1000,
            "current_power_w": 0,
            "remaining_power_w": 1000,
            "remaining_weight_kg": 100,
            "remaining_ports": 10,
            "activated": False,
        },
    ]
    slots = [
        {
            "id": f"CAB-01:L01:{start}",
            "rack_id": "CAB-01",
            "layer_id": "L01",
            "start_u": start,
            "end_u": start + request["u_size"] - 1,
            "source_id": "SRC-A",
            "network_switch_id": "SW-A",
            "soft_cost": start,
        }
        for start in (1, 3, 5)
    ] + [
        {
            "id": f"CAB-02:L01:{start}",
            "rack_id": "CAB-02",
            "layer_id": "L01",
            "start_u": start,
            "end_u": start + request["u_size"] - 1,
            "source_id": "SRC-B",
            "network_switch_id": "SW-B",
            "soft_cost": 100 + start,
        }
        for start in (1, 3, 5)
    ]
    return {
        "schema_version": 1,
        "strategy_id": "balanced_optimal",
        "max_candidates": 4,
        "time_limit_ms": 2000,
        "request": request,
        "racks": racks,
        "slots": slots,
    }


class CpSatSolverTests(unittest.TestCase):
    def test_returns_no_more_than_four_distinct_candidates(self):
        result = solve_problem(problem())
        self.assertIn(result["status"], {"optimal", "feasible"})
        self.assertEqual(len(result["candidates"]), 4)
        signatures = {
            tuple((item["device_index"], item["rack_id"], item["layer_id"], item["start_u"])
                  for item in candidate["placements"])
            for candidate in result["candidates"]
        }
        self.assertEqual(len(signatures), 4)

    def test_batch_devices_do_not_overlap_and_replica_domains_are_distinct(self):
        result = solve_problem(problem(count=2, replica_group="RG-01"))
        self.assertIn(result["status"], {"optimal", "feasible"})
        placements = result["candidates"][0]["placements"]
        self.assertEqual(len(placements), 2)
        self.assertNotEqual(placements[0]["rack_id"], placements[1]["rack_id"])

    def test_capacity_constraints_can_make_the_problem_infeasible(self):
        payload = problem(rated_power_w=2000)
        result = solve_problem(payload)
        self.assertEqual(result["status"], "infeasible")
        self.assertEqual(result["candidates"], [])

    def test_same_input_has_stable_candidate_order(self):
        first = solve_problem(problem())
        second = solve_problem(problem())
        self.assertEqual(first["candidates"], second["candidates"])

    def test_duplicate_slot_coordinates_do_not_create_duplicate_candidates(self):
        payload = problem()
        payload["slots"].append({
            **payload["slots"][0],
            "id": "CAB-01:L01:1:DUPLICATE",
        })

        result = solve_problem(payload)

        signatures = {
            tuple((item["device_index"], item["rack_id"], item["layer_id"], item["start_u"])
                  for item in candidate["placements"])
            for candidate in result["candidates"]
        }
        self.assertEqual(len(result["candidates"]), len(signatures))

    @patch("solver.cp_sat_solver.cp_model.CpSolver")
    @patch("solver.cp_sat_solver.time.monotonic", side_effect=[100.0, 100.045, 100.05])
    def test_passes_remaining_sub_ten_ms_budget_to_solver(self, monotonic, solver_class):
        solver = solver_class.return_value
        solver.parameters = SimpleNamespace()
        solver.solve.return_value = 0
        payload = problem()
        payload["time_limit_ms"] = 50

        result = solve_problem(payload)

        solver_class.assert_called_once()
        self.assertAlmostEqual(solver.parameters.max_time_in_seconds, 0.005)
        self.assertEqual(result["status"], "unknown")


if __name__ == "__main__":
    unittest.main()
