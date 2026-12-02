from __future__ import annotations

import unittest

from backend.app.api.auth import (
    AuthenticatedActor,
    AuthenticationError,
    AuthorizationError,
    StaticTokenAuthenticator,
    authorize_approval_action,
    authorize_role,
    authorize_scope,
    requires_four_eyes,
)
from backend.app.storage.sqlite_store import FourEyesViolationError


class TestControlPlaneAuth(unittest.TestCase):
    def setUp(self) -> None:
        self.requester = AuthenticatedActor(
            actor_id="alice_req",
            roles=frozenset({"requester"}),
            customer_ids=frozenset({"cust_alpha"}),
            product_ids=frozenset({"portal_edu"}),
        )
        self.dual_role = AuthenticatedActor(
            actor_id="alice_dual",
            roles=frozenset({"requester", "approver"}),
            customer_ids=frozenset({"cust_alpha"}),
            product_ids=frozenset({"portal_edu"}),
        )
        self.approver = AuthenticatedActor(
            actor_id="bob_approver",
            roles=frozenset({"approver"}),
            customer_ids=frozenset({"cust_alpha"}),
            product_ids=frozenset({"portal_edu"}),
        )
        self.auditor = AuthenticatedActor(
            actor_id="carol_auditor",
            roles=frozenset({"auditor"}),
            customer_ids=frozenset({"cust_alpha"}),
            product_ids=frozenset({"portal_edu"}),
        )

    def test_rbac_role_separation_and_deny_by_default(self) -> None:
        authorize_role(self.requester, {"requester"})
        authorize_role(self.approver, {"approver"})
        authorize_role(self.auditor, {"auditor"})

        with self.assertRaises(AuthorizationError):
            authorize_role(self.requester, {"approver"})
        with self.assertRaises(AuthorizationError):
            authorize_role(self.auditor, {"requester", "approver"})

        no_role_actor = AuthenticatedActor(
            actor_id="nobody",
            roles=frozenset(),
            customer_ids=frozenset({"cust_alpha"}),
            product_ids=frozenset({"portal_edu"}),
        )
        with self.assertRaises(AuthorizationError):
            authorize_role(no_role_actor, {"requester", "approver", "auditor"})

    def test_customer_and_product_scope_isolation(self) -> None:
        authorize_scope(self.requester, customer_id="cust_alpha", product_id="portal_edu")
        with self.assertRaises(AuthorizationError):
            authorize_scope(self.requester, customer_id="cust_beta", product_id="portal_edu")
        with self.assertRaises(AuthorizationError):
            authorize_scope(self.requester, customer_id="cust_alpha", product_id="other_prod")

    def test_environment_aware_four_eyes_separation(self) -> None:
        self.assertFalse(requires_four_eyes("local"))
        self.assertFalse(requires_four_eyes("sandbox"))
        self.assertTrue(requires_four_eyes("staging"))
        self.assertTrue(requires_four_eyes("production"))

        # Self-approval allowed in local and sandbox when caller holds approver role
        self.assertFalse(
            authorize_approval_action(
                self.dual_role,
                customer_id="cust_alpha",
                product_id="portal_edu",
                environment="local",
                requested_by="alice_dual",
            )
        )
        self.assertFalse(
            authorize_approval_action(
                self.dual_role,
                customer_id="cust_alpha",
                product_id="portal_edu",
                environment="sandbox",
                requested_by="alice_dual",
            )
        )

        # Self-approval strictly forbidden in staging and production
        for env in ("staging", "production"):
            with self.assertRaises(FourEyesViolationError):
                authorize_approval_action(
                    self.dual_role,
                    customer_id="cust_alpha",
                    product_id="portal_edu",
                    environment=env,
                    requested_by="alice_dual",
                )
            # Distinct approver succeeds
            self.assertTrue(
                authorize_approval_action(
                    self.approver,
                    customer_id="cust_alpha",
                    product_id="portal_edu",
                    environment=env,
                    requested_by="alice_dual",
                )
            )

    def test_static_token_authenticator_rejects_invalid_credentials(self) -> None:
        auth = StaticTokenAuthenticator({"tok_alice": self.requester})
        self.assertEqual(
            auth.authenticate_headers({"Authorization": "Bearer tok_alice"}).actor_id,
            "alice_req",
        )
        with self.assertRaises(AuthenticationError):
            auth.authenticate_headers({})
        with self.assertRaises(AuthenticationError):
            auth.authenticate_headers({"Authorization": "Basic abc"})
        with self.assertRaises(AuthenticationError):
            auth.authenticate_headers({"Authorization": "Bearer wrong"})


if __name__ == "__main__":
    unittest.main()
