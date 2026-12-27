#!/usr/bin/env python3
"""Publisher inference from source URLs. No network and no database."""

from __future__ import annotations

import sys
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / "scripts"))

from publisher_infer import choose_publisher, infer_publisher  # noqa: E402


class InferPublisherTest(unittest.TestCase):
    def test_canonical_host_mappings(self) -> None:
        cases = [
            ("https://www.esma.europa.eu/document/foo", "ESMA"),
            ("https://www.eba.europa.eu/publications/foo", "EBA"),
            ("https://www.ecb.europa.eu/press/pr/date/2026/html/foo.en.html", "ECB"),
            ("https://www.bankofengland.co.uk/financial-stability/dss", "Bank of England"),
            ("https://www.fca.org.uk/publications/foo", "FCA"),
            ("https://www.afme.eu/publications/foo", "AFME"),
            ("https://www.centralbank.ie/regulation/foo", "Central Bank of Ireland"),
            ("https://www.banque-france.fr/en/foo", "Banque de France"),
            ("https://www.amf-france.org/en/foo", "AMF"),
            ("https://www.clearstream.com/clearstream-en/foo", "Clearstream"),
            ("https://www.snb.ch/en/foo", "Swiss National Bank"),
            ("https://www.fese.eu/foo", "FESE"),
            ("https://eur-lex.europa.eu/legal-content/EN/TXT/?uri=CELEX:32022R0858", "EUR-Lex"),
            ("https://www.bafin.de/EN/foo", "BaFin"),
            ("https://www.cssf.lu/en/foo", "CSSF"),
            ("https://www.bancaditalia.it/media/foo", "Banca d'Italia"),
            ("https://www.consob.it/web/consob-and-its-activities/foo", "CONSOB"),
            ("https://www.esrb.europa.eu/pub/foo", "ESRB"),
            ("https://www.eiopa.europa.eu/publications/foo", "EIOPA"),
            (
                "https://digital-strategy.ec.europa.eu/en/policies/european-blockchain-services-infrastructure",
                "European Commission (DG CNECT)",
            ),
            (
                "https://finance.ec.europa.eu/publications/market-integration-and-supervision-package_en",
                "European Commission (DG FISMA)",
            ),
            ("https://ec.europa.eu/info/publications/foo_en", "European Commission"),
        ]
        for url, expected in cases:
            self.assertEqual(infer_publisher(url), expected, url)

    def test_ec_newsroom_eba_is_eba_not_commission(self) -> None:
        url = "https://ec.europa.eu/newsroom/eba/items/12345/en"
        self.assertEqual(infer_publisher(url), "EBA")
        sibling = "https://ec.europa.eu/newsroom/fisma/items/1/en"
        self.assertEqual(infer_publisher(sibling), "European Commission")

    def test_bis_path_variants(self) -> None:
        self.assertEqual(infer_publisher("https://www.bis.org/publ/foo.htm"), "BIS")
        self.assertEqual(
            infer_publisher("https://www.bis.org/fsi/fsipapers.htm"),
            "BIS (Financial Stability Institute)",
        )
        self.assertEqual(
            infer_publisher("https://www.bis.org/bcbs/publ/foo.htm"),
            "BIS (Basel Committee)",
        )
        self.assertEqual(
            infer_publisher("https://www.bis.org/basel_framework/index.htm"),
            "BIS (Basel Committee)",
        )

    def test_gov_uk_hm_treasury_only(self) -> None:
        self.assertEqual(
            infer_publisher(
                "https://www.gov.uk/government/organisations/hm-treasury/about"
            ),
            "HM Treasury",
        )
        self.assertEqual(
            infer_publisher("https://www.gov.uk/government/publications/hm-treasury-foo"),
            "HM Treasury",
        )
        self.assertIsNone(
            infer_publisher("https://www.gov.uk/government/organisations/hmrc")
        )

    def test_unknown_host_returns_none(self) -> None:
        self.assertIsNone(infer_publisher("https://www.example.test/report"))
        self.assertIsNone(infer_publisher("https://publications.europa.eu/foo"))
        self.assertIsNone(infer_publisher("not a url"))
        self.assertIsNone(infer_publisher(""))
        self.assertIsNone(infer_publisher("https://research.ec.europa.eu/foo"))

    def test_choose_publisher_never_overwrites_existing(self) -> None:
        url = "https://www.esma.europa.eu/document/foo"
        self.assertEqual(choose_publisher(None, url), "ESMA")
        self.assertEqual(choose_publisher("", url), "ESMA")
        self.assertEqual(choose_publisher("   ", url), "ESMA")
        self.assertEqual(choose_publisher("Custom Label", url), "Custom Label")
        self.assertEqual(
            choose_publisher("European Commission", "https://www.example.test/x"),
            "European Commission",
        )
        self.assertIsNone(choose_publisher(None, "https://www.example.test/x"))


if __name__ == "__main__":
    unittest.main()
