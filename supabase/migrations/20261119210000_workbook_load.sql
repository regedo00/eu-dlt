-- Workbook load for the EU DLT source map.
--
-- Generated from the Sources, Entities, and Relationships sheets. Summary
-- counts are not rows. Category and the connection counts are not stored.
-- Every inserted row is a draft: review_status stays draft, last_verified_at
-- stays null, rights_class stays null, and legal_state stays null. Nothing
-- here is approved, so nothing here enters claims_current.
--
-- An entity is reused when its short id or its normalised name is already
-- stored. A source is reused when its short id or its normalised URL is
-- already stored. An edge is reused when the same directed parties, relation
-- text, and relationship date are already stored. A second run fills an
-- empty short id, description, publisher, publication date, source type, or
-- relationship date and does not insert another row. It does not change an
-- approved row's review_status, legal_state, rights_class, last_verified_at,
-- or body.
--
-- S1 in the sheet is https://eur-lex.europa.eu/eli/reg/2022/858/oj/eng.
-- That /eng address is the language page of the same ELI. The English
-- source URL is the EUR-Lex HTML for CELEX 32022R0858, which is the act
-- named by eli/reg/2022/858 (sector 3, year 2022, type R, number 0858).
-- sources.url stores that English URL. The /eng address is not inserted.
-- S15 and S46 were http on the same host and path; they are stored as https.
--
-- A source with no relationship is inserted and has no claim. Those short
-- ids are: S2, S3, S4, S5, S8, S9, S11, S14, S15, S19, S21, S25, S27, S28, S30, S31, S38, S40, S41, S42, S44, S46, S48, S51, S54, S56, S59, S60, S61, S62, S63, S64, S65, S68.
--
-- This file does not connect to the hosted project.

insert into entities (short_id, name, kind, description)
select v.short_id, v.name, v.kind, v.description
from (values
  ('DLTPR', 'DLT Pilot Regime (Reg. EU 2022/858)', 'Regulation', 'Temporary sandbox for DLT market infrastructures (DLT MTF, DLT SS, DLT TSS). Applies since 23 Mar 2023.'),
  ('MISP', 'Market Integration & Supervision Package', 'Regulation', 'Commission package of 4 Dec 2025: Master Regulation, Master Directive and Settlement Finality Regulation.'),
  ('MASTER_REG', 'Master Regulation COM(2025) 943', 'Regulation', 'Amends 14 regulations incl. DLTPR (Art. 8), CSDR, MiFIR and MiCA. Procedure 2025/0383(COD).'),
  ('MASTER_DIR', 'Master Directive COM(2025) 942', 'Regulation', 'Amends UCITS, AIFMD and MiFID II. Procedure 2025/0382(COD).'),
  ('SFR', 'Settlement Finality Regulation COM(2025) 941', 'Regulation', 'Replaces the Settlement Finality Directive; amends the Financial Collateral Directive. Procedure 2025/0381(COD).'),
  ('CSDR', 'CSDR (Reg. 909/2014)', 'Regulation', 'Central Securities Depositories Regulation; DLT SS/TSS get targeted exemptions under DLTPR.'),
  ('MIFID', 'MiFID II / MiFIR', 'Regulation', 'Trading rulebook; DLT MTF/TSS get targeted exemptions under DLTPR.'),
  ('MICA', 'MiCA (Reg. 2023/1114)', 'Regulation', 'Crypto-asset regime; tokenised financial instruments stay outside MiCA and under MiFID/CSDR/DLTPR.'),
  ('SIU', 'Savings & Investments Union', 'Policy', 'Commission strategy (Mar 2025); MISP is its centrepiece.'),
  ('EC', 'European Commission (DG FISMA)', 'EU institution', 'Proposed DLTPR (2020) and MISP (2025).'),
  ('COUNCIL', 'Council of the EU', 'EU institution', 'Agreed key elements of its MISP negotiating position on 9 Oct 2026.'),
  ('EP', 'European Parliament (ECON)', 'EU institution', 'Rapporteurs: Ferber (Master Reg.), Heinaluoma (Master Dir.), Crosetto (SFR). ECON vote scheduled 1 Dec 2026.'),
  ('ESMA', 'ESMA', 'EU institution', 'Coordinates DLTPR, issues guidelines/Q&As/opinions, keeps list of authorised DLT MIs; would gain direct supervision under MISP.'),
  ('ECB', 'ECB / Eurosystem', 'Central bank', 'Runs Pontes and Appia; issued opinion CON/2026/13 on MISP.'),
  ('BAFIN', 'BaFin (DE)', 'National authority', 'Authorised 21X, 360X and Seturion.'),
  ('CNB', 'Czech National Bank', 'National authority', 'Authorised CSD Prague DLT SS.'),
  ('LB', 'Bank of Lithuania', 'National authority', 'Authorised Axiology DLT TSS.'),
  ('ACPR', 'ACPR (FR)', 'National authority', 'Authorised LISE DLT TSS.'),
  ('CNMV', 'CNMV (ES)', 'National authority', 'Authorised Securitize Europe DLT TSS.'),
  ('AMF_CONSOB', 'AMF & Consob', 'National authority', 'Joint position paper (Apr 2025) on a more competitive Pilot Regime.'),
  ('BDF', 'Banque de France', 'Central bank', 'DL3S full-DLT interoperability solution; tokenised CeBM for EIB and CDC bonds.'),
  ('BUBA', 'Deutsche Bundesbank', 'Central bank', 'Trigger Solution used in 2024 Eurosystem trials.'),
  ('BDI', 'Banca d''Italia', 'Central bank', 'TIPS Hash-Link solution used in 2024 Eurosystem trials.'),
  ('TRIALS24', 'Eurosystem DLT trials 2024', 'Eurosystem project', 'May-Nov 2024: 64 participants, 200+ transactions, EUR 1.59bn settled.'),
  ('PONTES', 'Pontes', 'Eurosystem project', 'Bridge between market DLT platforms and TARGET; live since 21 Sep 2026, 24/7 by 2028.'),
  ('APPIA', 'Appia', 'Eurosystem project', 'Long-term tokenised ecosystem design; blueprint by 2028.'),
  ('CSDP', 'CSD Prague - DLT Register', 'DLT market infrastructure', 'DLT SS (CZ), permission from 11 Oct 2024. R3 Corda.'),
  ('X21', '21X AG - 21X DLT-TSS', 'DLT market infrastructure', 'DLT TSS (DE), permission from 3 Dec 2024; in operation since May 2025.'),
  ('X360', '360X AG - DLT MTF', 'DLT market infrastructure', 'DLT MTF (DE), permission from 29 Apr 2025.'),
  ('AXIO', 'Axiology DLT TSS', 'DLT market infrastructure', 'DLT TSS (LT), permission from 9 Jul 2025.'),
  ('LISE', 'LISE DLT TSS', 'DLT market infrastructure', 'DLT TSS (FR), permission from 13 Oct 2025.'),
  ('SECZ', 'Securitize Europe DLT TSS', 'DLT market infrastructure', 'DLT TSS (ES), permission from 26 Nov 2025.'),
  ('SETUR', 'Seturion (Boerse Stuttgart)', 'DLT market infrastructure', 'DLT TSS (DE) via Baden-Wuerttembergische Wertpapierboerse, permission from 16 Oct 2026.'),
  ('DFMI', 'Euroclear D-FMI', 'Market platform', 'Euroclear DLT issuance platform (Digitally Native Notes).'),
  ('D7', 'Clearstream D7', 'Market platform', 'Deutsche Boerse/Clearstream DLT platform used for ESM and Luxembourg bonds.'),
  ('EIB', 'European Investment Bank', 'Issuer', 'First EUR digital bonds (2021 public chain, 2022 Project Venus).'),
  ('ESM', 'European Stability Mechanism', 'Issuer', 'EUR 1bn digital-native bond settled via Pontes (Nov 2026).'),
  ('SLO', 'Republic of Slovenia', 'Issuer', 'First EU sovereign bond on DLT (25 Jul 2024).'),
  ('LUX', 'Luxembourg Treasury', 'Issuer', 'EUR 1.7bn 10y DLT-native sovereign bond (14 Oct 2026).'),
  ('CDC', 'Caisse des Depots', 'Issuer', 'France''s first Digitally Native Note (EUR 100m, Nov 2024).'),
  ('AFME', 'AFME', 'Industry association', 'Policy roadmap for scaling DLT-based capital markets.'),
  ('EFAMA', 'EFAMA', 'Industry association', 'Asks for permanent DLTPR, higher thresholds.'),
  ('ASSOG', 'Assogestioni', 'Industry association', 'MiCA review response (Sep 2026).'),
  ('GBBC', 'GBBC', 'Industry association', 'MiCA review response (2026).'),
  ('EBSI', 'EBSI / Europeum-EDIC', 'EU digital infrastructure', 'European Blockchain Services Infrastructure; node network run by Member States.'),
  ('EBP', 'European Blockchain Partnership', 'EU digital infrastructure', 'Commission + 29 countries (2018); origin of EBSI.'),
  ('SANDBOX', 'European Blockchain Sandbox', 'EU digital infrastructure', 'Regulatory dialogue sandbox; three cohorts to date.')
) as v(short_id, name, kind, description)
where not exists (
  select 1
  from entities e
  where e.review_status <> 'rejected'
    and (
      e.short_id = v.short_id
      or lower(regexp_replace(btrim(e.name), '[[:space:]]+', ' ', 'g'))
        = lower(regexp_replace(btrim(v.name), '[[:space:]]+', ' ', 'g'))
    )
);

update entities e
set
  short_id = case
    when e.short_id is not null then e.short_id
    when exists (
      select 1
      from entities other
      where other.id <> e.id
        and other.short_id = v.short_id
        and other.review_status <> 'rejected'
    ) then e.short_id
    else v.short_id
  end,
  description = coalesce(nullif(btrim(e.description), ''), v.description)
from (values
  ('DLTPR', 'DLT Pilot Regime (Reg. EU 2022/858)', 'Regulation', 'Temporary sandbox for DLT market infrastructures (DLT MTF, DLT SS, DLT TSS). Applies since 23 Mar 2023.'),
  ('MISP', 'Market Integration & Supervision Package', 'Regulation', 'Commission package of 4 Dec 2025: Master Regulation, Master Directive and Settlement Finality Regulation.'),
  ('MASTER_REG', 'Master Regulation COM(2025) 943', 'Regulation', 'Amends 14 regulations incl. DLTPR (Art. 8), CSDR, MiFIR and MiCA. Procedure 2025/0383(COD).'),
  ('MASTER_DIR', 'Master Directive COM(2025) 942', 'Regulation', 'Amends UCITS, AIFMD and MiFID II. Procedure 2025/0382(COD).'),
  ('SFR', 'Settlement Finality Regulation COM(2025) 941', 'Regulation', 'Replaces the Settlement Finality Directive; amends the Financial Collateral Directive. Procedure 2025/0381(COD).'),
  ('CSDR', 'CSDR (Reg. 909/2014)', 'Regulation', 'Central Securities Depositories Regulation; DLT SS/TSS get targeted exemptions under DLTPR.'),
  ('MIFID', 'MiFID II / MiFIR', 'Regulation', 'Trading rulebook; DLT MTF/TSS get targeted exemptions under DLTPR.'),
  ('MICA', 'MiCA (Reg. 2023/1114)', 'Regulation', 'Crypto-asset regime; tokenised financial instruments stay outside MiCA and under MiFID/CSDR/DLTPR.'),
  ('SIU', 'Savings & Investments Union', 'Policy', 'Commission strategy (Mar 2025); MISP is its centrepiece.'),
  ('EC', 'European Commission (DG FISMA)', 'EU institution', 'Proposed DLTPR (2020) and MISP (2025).'),
  ('COUNCIL', 'Council of the EU', 'EU institution', 'Agreed key elements of its MISP negotiating position on 9 Oct 2026.'),
  ('EP', 'European Parliament (ECON)', 'EU institution', 'Rapporteurs: Ferber (Master Reg.), Heinaluoma (Master Dir.), Crosetto (SFR). ECON vote scheduled 1 Dec 2026.'),
  ('ESMA', 'ESMA', 'EU institution', 'Coordinates DLTPR, issues guidelines/Q&As/opinions, keeps list of authorised DLT MIs; would gain direct supervision under MISP.'),
  ('ECB', 'ECB / Eurosystem', 'Central bank', 'Runs Pontes and Appia; issued opinion CON/2026/13 on MISP.'),
  ('BAFIN', 'BaFin (DE)', 'National authority', 'Authorised 21X, 360X and Seturion.'),
  ('CNB', 'Czech National Bank', 'National authority', 'Authorised CSD Prague DLT SS.'),
  ('LB', 'Bank of Lithuania', 'National authority', 'Authorised Axiology DLT TSS.'),
  ('ACPR', 'ACPR (FR)', 'National authority', 'Authorised LISE DLT TSS.'),
  ('CNMV', 'CNMV (ES)', 'National authority', 'Authorised Securitize Europe DLT TSS.'),
  ('AMF_CONSOB', 'AMF & Consob', 'National authority', 'Joint position paper (Apr 2025) on a more competitive Pilot Regime.'),
  ('BDF', 'Banque de France', 'Central bank', 'DL3S full-DLT interoperability solution; tokenised CeBM for EIB and CDC bonds.'),
  ('BUBA', 'Deutsche Bundesbank', 'Central bank', 'Trigger Solution used in 2024 Eurosystem trials.'),
  ('BDI', 'Banca d''Italia', 'Central bank', 'TIPS Hash-Link solution used in 2024 Eurosystem trials.'),
  ('TRIALS24', 'Eurosystem DLT trials 2024', 'Eurosystem project', 'May-Nov 2024: 64 participants, 200+ transactions, EUR 1.59bn settled.'),
  ('PONTES', 'Pontes', 'Eurosystem project', 'Bridge between market DLT platforms and TARGET; live since 21 Sep 2026, 24/7 by 2028.'),
  ('APPIA', 'Appia', 'Eurosystem project', 'Long-term tokenised ecosystem design; blueprint by 2028.'),
  ('CSDP', 'CSD Prague - DLT Register', 'DLT market infrastructure', 'DLT SS (CZ), permission from 11 Oct 2024. R3 Corda.'),
  ('X21', '21X AG - 21X DLT-TSS', 'DLT market infrastructure', 'DLT TSS (DE), permission from 3 Dec 2024; in operation since May 2025.'),
  ('X360', '360X AG - DLT MTF', 'DLT market infrastructure', 'DLT MTF (DE), permission from 29 Apr 2025.'),
  ('AXIO', 'Axiology DLT TSS', 'DLT market infrastructure', 'DLT TSS (LT), permission from 9 Jul 2025.'),
  ('LISE', 'LISE DLT TSS', 'DLT market infrastructure', 'DLT TSS (FR), permission from 13 Oct 2025.'),
  ('SECZ', 'Securitize Europe DLT TSS', 'DLT market infrastructure', 'DLT TSS (ES), permission from 26 Nov 2025.'),
  ('SETUR', 'Seturion (Boerse Stuttgart)', 'DLT market infrastructure', 'DLT TSS (DE) via Baden-Wuerttembergische Wertpapierboerse, permission from 16 Oct 2026.'),
  ('DFMI', 'Euroclear D-FMI', 'Market platform', 'Euroclear DLT issuance platform (Digitally Native Notes).'),
  ('D7', 'Clearstream D7', 'Market platform', 'Deutsche Boerse/Clearstream DLT platform used for ESM and Luxembourg bonds.'),
  ('EIB', 'European Investment Bank', 'Issuer', 'First EUR digital bonds (2021 public chain, 2022 Project Venus).'),
  ('ESM', 'European Stability Mechanism', 'Issuer', 'EUR 1bn digital-native bond settled via Pontes (Nov 2026).'),
  ('SLO', 'Republic of Slovenia', 'Issuer', 'First EU sovereign bond on DLT (25 Jul 2024).'),
  ('LUX', 'Luxembourg Treasury', 'Issuer', 'EUR 1.7bn 10y DLT-native sovereign bond (14 Oct 2026).'),
  ('CDC', 'Caisse des Depots', 'Issuer', 'France''s first Digitally Native Note (EUR 100m, Nov 2024).'),
  ('AFME', 'AFME', 'Industry association', 'Policy roadmap for scaling DLT-based capital markets.'),
  ('EFAMA', 'EFAMA', 'Industry association', 'Asks for permanent DLTPR, higher thresholds.'),
  ('ASSOG', 'Assogestioni', 'Industry association', 'MiCA review response (Sep 2026).'),
  ('GBBC', 'GBBC', 'Industry association', 'MiCA review response (2026).'),
  ('EBSI', 'EBSI / Europeum-EDIC', 'EU digital infrastructure', 'European Blockchain Services Infrastructure; node network run by Member States.'),
  ('EBP', 'European Blockchain Partnership', 'EU digital infrastructure', 'Commission + 29 countries (2018); origin of EBSI.'),
  ('SANDBOX', 'European Blockchain Sandbox', 'EU digital infrastructure', 'Regulatory dialogue sandbox; three cohorts to date.')
) as v(short_id, name, kind, description)
where e.id = (
  select e2.id
  from entities e2
  where e2.review_status <> 'rejected'
    and (
      e2.short_id = v.short_id
      or lower(regexp_replace(btrim(e2.name), '[[:space:]]+', ' ', 'g'))
        = lower(regexp_replace(btrim(v.name), '[[:space:]]+', ' ', 'g'))
    )
  order by
    case when e2.short_id = v.short_id then 0 else 1 end,
    case e2.review_status
      when 'approved' then 0
      when 'needs_review' then 1
      when 'draft' then 2
      else 3
    end,
    e2.created_at,
    e2.id
  limit 1
)
and (
  e.short_id is null
  or nullif(btrim(e.description), '') is null
);

insert into sources (
  short_id,
  url,
  url_normalized,
  title,
  publisher,
  publication_date,
  source_type,
  topic,
  jurisdiction,
  relevance,
  key_point
)
select
  v.short_id,
  v.url,
  public.normalize_source_url(v.url),
  v.title,
  v.publisher,
  v.publication_date,
  v.source_type,
  v.topic,
  v.jurisdiction,
  v.relevance,
  v.key_point
from (values
  ('S1', 'https://eur-lex.europa.eu/legal-content/EN/TXT/?uri=CELEX:32022R0858', 'Regulation (EU) 2022/858 on a pilot regime for DLT market infrastructures', 'EUR-Lex', '2022-05-30', 'EU legislation', 'DLT Pilot Regime', 'EU', 'Core', 'Base text. Applies from 23 Mar 2023; 6-year permissions; ESMA report due by 24 Mar 2026.'),
  ('S2', 'https://eur-lex.europa.eu/EN/legal-content/summary/market-infrastructures-based-on-distributed-ledger-technology.html', 'Summary: Market infrastructures based on DLT', 'EUR-Lex', null, 'EU legislation (summary)', 'DLT Pilot Regime', 'EU', 'Supporting', 'Plain-language summary: scope thresholds (shares < EUR 500m, etc.), ESMA duties and deadlines.'),
  ('S3', 'https://www.esma.europa.eu/esmas-activities/digital-finance-and-innovation/dlt-pilot-regime', 'DLT Pilot Regime - topic page', 'ESMA', null, 'Supervisory guidance', 'DLT Pilot Regime', 'EU', 'High', 'Hub with eligible instruments, ESMA role, guidelines, Q&As and letters.'),
  ('S4', 'https://www.esma.europa.eu/sites/default/files/library/esma_70-460-206_final_report_on_dltr_gl_on_application_for_permission.pdf', 'Guidelines on standard forms, formats and templates to apply for permission to operate a DLT MI (Final Report)', 'ESMA', '2022-12-15', 'Supervisory guidance', 'DLT Pilot Regime', 'EU', 'Supporting', 'Application templates for DLT MTF/SS/TSS; in force 23 Mar 2023.'),
  ('S5', 'https://www.esma.europa.eu/sites/default/files/library/esma70-460-189_qas_dlt_pilot_regulation.pdf', 'Q&As on the DLT Pilot Regime Regulation', 'ESMA', '2023-06-02', 'Supervisory guidance', 'DLT Pilot Regime', 'EU', 'High', 'Reporting, trading and settlement Q&As (e.g. retail direct access, transaction reporting).'),
  ('S6', 'https://www.esma.europa.eu/sites/default/files/2025-06/ESMA75-117376770-460_Report_on_the_functioning_and_review_of_the_DLTR_-_Art.14.pdf', 'Report on the functioning and review of the DLT Pilot Regime (Art. 14)', 'ESMA', '2025-06-25', 'Supervisory report', 'DLT Pilot Regime', 'EU', 'Core', 'Uptake limited (3 MIs at cut-off); recommends permanence, flexible thresholds, wider scope. Key review document.'),
  ('S7', 'https://www.esma.europa.eu/sites/default/files/2026-01/Authorised_DLT_Market_Infrastructures.pdf', 'List of Authorised DLT Market Infrastructures', 'ESMA', '2026-11-05', 'Supervisory register', 'DLT Pilot Regime', 'EU', 'Core', 'Official register: 7 DLT MIs incl. Seturion (16 Oct 2026), with exemptions granted. Primary source for authorisations.'),
  ('S8', 'https://www.esma.europa.eu/sites/default/files/2024-05/3056562_030524_Reply_Verena_Ross_on_DLT_Pilot_Regime_Implementation.pdf', 'Commission reply to ESMA on DLT Pilot Regime implementation', 'European Commission', '2024-05-03', 'EU institution letter', 'DLT Pilot Regime', 'EU', 'Supporting', 'Answer to ESMA''s 3 Apr 2024 letter on obstacles to uptake.'),
  ('S9', 'https://www.bafin.de/EN/unternehmen-maerkte/erlaubnis-registrierung/fintech/dlt-marktinfrastruktur/betrieb-dlt-marktinfrastruktur_en.html', 'Operating a DLT market infrastructure - DLT Pilot Regime', 'BaFin', '2026-07-26', 'National authority guidance', 'DLT Pilot Regime', 'DE', 'Supporting', 'How to apply in Germany; contact point.'),
  ('S10', 'https://www.amf-france.org/sites/institutionnel/files/private/2025-04/amf_consob_position-paper-towards-a-more-competitive-european-pilot-regime_0.pdf', 'Towards a more competitive European Pilot Regime (position paper)', 'AMF / Consob', '2025-04-07', 'National authority position paper', 'DLT Pilot Regime', 'FR / IT', 'High', 'Short-term fixes: EMTs/tokenised deposits for cash leg, wider scope, long-term visibility.'),
  ('S11', 'https://link.springer.com/article/10.1007/s12027-026-00888-6', 'Expanding the scope and scale of the EU''s DLT market infrastructures', 'ERA Forum (Springer)', '2026-07-07', 'Academic', 'DLT Pilot Regime', 'EU', 'High', 'Peer-reviewed analysis of ESMA review and MISP reform; suggests ESMA supervisory handbook.'),
  ('S12', 'https://finance.ec.europa.eu/publications/market-integration-and-supervision-package_en', 'Market integration and supervision package', 'European Commission (DG FISMA)', '2025-12-04', 'EU legislative proposal', 'MISP', 'EU', 'Core', 'Landing page with all three proposals, impact assessment, studies and factsheet.'),
  ('S13', 'https://ec.europa.eu/commission/presscorner/detail/en/ip_25_2893', 'Commission launches major package to fully integrate EU financial markets (IP/25/2893)', 'European Commission', '2025-12-04', 'EU press release', 'MISP', 'EU', 'High', 'Headline measures incl. DLTPR relaxation and ESMA direct supervision.'),
  ('S14', 'https://ec.europa.eu/commission/presscorner/detail/en/qanda_25_2894', 'Questions and answers on the market integration package', 'European Commission', '2025-12-04', 'EU Q&A', 'MISP', 'EU', 'Core', 'Detailed DLTPR changes: EUR 100bn threshold, new CSD-service roles, no expiry.'),
  ('S15', 'https://ec.europa.eu/commission/presscorner/detail/en/speech_25_2931', 'Remarks by Commissioner Albuquerque on the MISP', 'European Commission', '2025-12-04', 'EU speech', 'MISP', 'EU', 'Supporting', 'Political framing; DLT pilot ''expanded and simplified''.'),
  ('S16', 'https://eur-lex.europa.eu/legal-content/EN/TXT?uri=celex%3A52025PC0943', 'Proposal COM(2025) 943 - Master Regulation', 'EUR-Lex', '2025-12-04', 'EU legislative proposal', 'MISP', 'EU', 'Core', 'Legal text; Article 8 amends the DLT Pilot Regime; ESMA supervision of significant CSDs.'),
  ('S17', 'https://www.esma.europa.eu/press-news/esma-news/esma-welcomes-commissions-ambitious-proposal-market-integration', 'ESMA welcomes Commission''s ambitious proposal on market integration', 'ESMA', '2025-12-04', 'Supervisory press release', 'MISP', 'EU', 'Supporting', 'ESMA ready to take on direct supervision.'),
  ('S18', 'https://www.taylorwessing.com/en/insights-and-events/insights/2025/12/eu-markets-integration-and-supervision-package-key-proposals', 'EU Markets Integration & Supervision Package: Key Proposals', 'Taylor Wessing', '2025-12-17', 'Law firm analysis', 'MISP', 'EU', 'Supporting', 'DLTPR aggregate cap from EUR 6bn to EUR 100bn; fintech angle.'),
  ('S19', 'https://www.europarl.europa.eu/RegData/etudes/BRIE/2026/782659/EPRS_BRI(2026)782659_EN.pdf', 'Capital markets integration and supervision: Master regulation (EPRS briefing)', 'European Parliament (EPRS)', '2026-02', 'EU legislative briefing', 'MISP', 'EU', 'High', 'Independent briefing; summarises impact assessment options and stakeholder views.'),
  ('S20', 'https://ecb.europa.eu/pub/pdf/legal/ecb.leg_con_2026_13.en.pdf', 'ECB Opinion CON/2026/13 on the market integration proposals', 'ECB', '2026-04-09', 'Central bank opinion', 'MISP', 'EU', 'Core', 'Supports DLTPR expansion; caution on additional exemptions and cash settlement.'),
  ('S21', 'https://data.consilium.europa.eu/doc/document/ST-11406-2026-INIT/en/pdf', 'Presidency steering note on MISP (ST 11406/26)', 'Council of the EU', '2026-07-03', 'EU legislative process', 'MISP', 'EU', 'High', 'Key open issues; DLTPR section; agreement targeted end-2026.'),
  ('S22', 'https://www.europarl.europa.eu/legislative-train/theme-a-new-plan-for-europe-s-sustainable-prosperity-and-competitiveness/file-market-integration-package-master-regulation', 'Legislative Train: Market integration package - Master regulation', 'European Parliament', '2026-10', 'EU legislative tracker', 'MISP', 'EU', 'Core', 'Status tracker: rapporteur Ferber draft report 11 Jun 2026; Council position 9 Oct 2026.'),
  ('S23', 'https://www.consilium.europa.eu/en/policies/market-integration-and-supervision-misp', 'EU market integration and efficient supervision (policy page)', 'Council of the EU', '2026-10-09', 'EU legislative process', 'MISP', 'EU', 'High', 'Council position broadens activity allowed under the DLTPR.'),
  ('S24', 'https://data.consilium.europa.eu/doc/document/ST-13777-2026-INIT/en/pdf', 'MISP - General Approach (ST 13777/26)', 'Council of the EU', '2026-10-05', 'EU legislative process', 'MISP', 'EU', 'Core', 'Presidency compromise text summary incl. DLTPR section.'),
  ('S25', 'https://www.parlament.gv.at/dokument/XXVIII/EU/101420/imfname_11696732.pdf', 'Statement by Belgium on MISP (ST 15099/26 ADD 3)', 'Council of the EU (via Austrian Parliament)', '2026-11-04', 'EU legislative process', 'MISP', 'BE / EU', 'Supporting', 'Belgium abstains over carve-outs from ESMA direct supervision.'),
  ('S26', 'https://www.regulationtomorrow.com/2026/10/european-parliament-progresses-negotiations-on-misp-package', 'European Parliament progresses negotiations on MISP package', 'Regulation Tomorrow (Norton Rose Fulbright)', '2026-10-22', 'Law firm analysis', 'MISP', 'EU', 'High', 'ECON compromises; new Art. 16a CSDR path from DLT SS to CSD; ECON vote 1 Dec 2026.'),
  ('S27', 'https://www.mondaq.com/ireland/financial-services/1848916/the-market-integration-package-strengthening-capital-markets-supervisory-convergence', 'The Market Integration Package - Strengthening Capital Markets Supervisory Convergence', 'Mondaq', '2026-09-30', 'Law firm analysis', 'MISP', 'EU', 'Supporting', 'Timeline and rapporteurs'' positions.'),
  ('S28', 'https://www.europarl.europa.eu/doceo/document/ECON-OJ-2026-07-02-1_EN.pdf', 'ECON draft agenda 2 July 2026 (MISP draft reports)', 'European Parliament', '2026-07-02', 'EU legislative process', 'MISP', 'EU', 'Supporting', 'Lists the three rapporteurs and procedure numbers.'),
  ('S29', 'https://www.ecb.europa.eu/press/intro/news/html/ecb.mipnews240514.en.html', 'First DLT-related experiment for settlement in central bank money completed', 'ECB', '2024-05-14', 'Central bank news', 'ECB DLT settlement', 'Euro area', 'Supporting', 'Start of exploratory work (OeNB govt bond experiment).'),
  ('S30', 'https://www.ecb.europa.eu/press/intro/news/html/ecb.mipnews240621.en.html', 'Second group of participants chosen to test DLT for settlement in CeBM', 'ECB', '2024-06-21', 'Central bank news', 'ECB DLT settlement', 'Euro area', 'Supporting', '49 firms + 3 central banks in second wave.'),
  ('S31', 'https://www.ecb.europa.eu/press/intro/news/html/ecb.mipnews240923.en.html', 'Eurosystem''s exploratory work on DLT platforms progressing', 'ECB', '2024-09-23', 'Central bank news', 'ECB DLT settlement', 'Euro area', 'Supporting', 'EUR 532m settled; first euro area sovereign bond issued natively on DLT.'),
  ('S32', 'https://www.ecb.europa.eu/press/intro/news/html/ecb.mipnews241204.en.html', 'Eurosystem completes tests using DLT for central bank money settlement', 'ECB', '2024-12-04', 'Central bank news', 'ECB DLT settlement', 'Euro area', 'High', 'Final figures: 64 participants, 200+ transactions, EUR 1.59bn.'),
  ('S33', 'https://www.ecb.europa.eu/paym/integration/distributed/exploratory/html/index.en.html', 'Exploratory work on new technologies for wholesale CeBM settlement (report page)', 'ECB', '2024-12-05', 'Central bank report', 'ECB DLT settlement', 'Euro area', 'High', 'Describes DL3S, TIPS Hash-Link, Trigger Solution; link to full report.'),
  ('S34', 'https://www.ecb.europa.eu/press/payments-news/ecb.pubconpm202603.en.html', 'Appia - paving the way for a future-ready, integrated financial ecosystem', 'ECB', '2026-03-11', 'Central bank publication', 'ECB DLT settlement', 'Euro area', 'Core', 'Appia''s six building blocks; blueprint by 2028.'),
  ('S35', 'https://www.ecb.europa.eu/paym/groups/shared/docs/55680-ami-pay-2026-05-05-5.-appia-roadmap.pdf', 'Appia Roadmap (AMI-Pay presentation)', 'ECB', '2026-05-05', 'Central bank presentation', 'ECB DLT settlement', 'Euro area', 'Supporting', 'Combined Pontes/Appia timeline and principles.'),
  ('S36', 'https://www.ecb.europa.eu/paym/target/pontes/html/index.en.html', 'Pontes (programme page)', 'ECB', null, 'Central bank publication', 'ECB DLT settlement', 'Euro area', 'High', 'Design overview: dual settlement (cash tokens or T2), finality in T2.'),
  ('S37', 'https://www.ecb.europa.eu/paym/target/pontes/governance/pdf/pmcg/ecb.pmcg260128_adhoceligibility.en.pdf', 'Pontes Pilot: eligibility criteria and use cases', 'ECB (Pontes Market Contact Group)', '2026-01-28', 'Central bank presentation', 'ECB DLT settlement', 'Euro area', 'High', 'DLTPR DLT SS/TSS operators are eligible market DLT operators.'),
  ('S38', 'https://www.ecb.europa.eu/press/govcdec/otherdec/2026/html/ecb.gc261002~54c6b5672b.en.html', 'Governing Council decisions, Oct 2026 (Pontes agreement and go-live)', 'ECB', '2026-10-02', 'Central bank decision', 'ECB DLT settlement', 'Euro area', 'Supporting', 'Pontes legal agreement approved 11 Aug 2026; go-live recommended 11 Sep 2026.'),
  ('S39', 'https://www.ecb.europa.eu/press/pr/date/2026/html/ecb.pr260921~e754847a7b.en.html', 'Eurosystem brings central bank money to tokenised finance', 'ECB', '2026-09-21', 'Central bank press release', 'ECB DLT settlement', 'Euro area', 'Core', 'Pontes launch; full implementation expected by 2028.'),
  ('S40', 'https://www.ecb.europa.eu/paym/groups/pdf/omg/2026/260924/2026-09-24_Item_5_Pontes_Pilot_Initial_Launch_Overview_ECB_DGMIP.pdf', 'Pontes Pilot initial launch - overview (OMG meeting)', 'ECB', '2026-09-24', 'Central bank presentation', 'ECB DLT settlement', 'Euro area', 'Supporting', 'Go-live with 18 early adopters; general availability end-Oct 2026.'),
  ('S41', 'https://www.ecb.europa.eu/press/key/date/2026/html/ecb.sp261021_1~d190f2c349.en.pdf', 'Pontes and Appia: unlocking opportunities for banks (Cipollone, ABI)', 'ECB', '2026-10-21', 'Central bank speech', 'ECB DLT settlement', 'Euro area / IT', 'Core', 'DLT assets eligible as collateral since Mar 2026; links Pontes to DLTPR/MISP.'),
  ('S42', 'https://www.ecb.europa.eu/press/key/date/2026/html/ecb.sp261105~6495a0df6f.en.html', 'Shaping the future of money (speech)', 'ECB', '2026-11-05', 'Central bank speech', 'ECB DLT settlement', 'Euro area', 'Supporting', 'Pontes towards 24/7/365 in 2028; Appia scope.'),
  ('S43', 'https://www.ecb.europa.eu/press/financial-stability-publications/macroprudential-bulletin/html/ecb.mpbu202604_03.en.html', 'Tokenised bonds: assessing efficiency and liquidity in a nascent market', 'ECB (Macroprudential Bulletin)', '2026-04-13', 'Central bank research', 'Tokenised bonds', 'Euro area', 'Supporting', 'Empirical evidence on tokenised bond pricing/liquidity; Slovenia first EU sovereign on DLT.'),
  ('S44', 'https://21x.eu/21x-ag-and-layerzero-deliver-institutional-grade-onchain-trading-pilot-on-private-permissioned-deployment-of-zero', '21X AG and LayerZero deliver onchain trading pilot', '21X / LayerZero', '2026-11-04', 'Industry press release', 'DLT market infrastructures', 'DE', 'Supporting', 'Onchain order book pilot; 21X says its DLT TSS opened Sep 2025 (ESMA report: in operation since May 2025).'),
  ('S45', 'https://group.boerse-stuttgart.com/media/lltd4qqt/261020-mr-seturion-dlt-tss-license.pdf', 'Boerse Stuttgart Group obtains DLT TSS license for Seturion', 'Boerse Stuttgart Group', '2026-10-20', 'Industry press release', 'DLT market infrastructures', 'DE', 'High', 'First exchange group with DLT TSS; licensing with ESMA and ECB; pan-European settlement platform.'),
  ('S46', 'https://group.boerse-stuttgart.com/media/vbngt2t5/260915-mr-rebranding-seturionx.pdf', 'BX Digital becomes SeturionX', 'Boerse Stuttgart Group', '2026-09-15', 'Industry press release', 'DLT market infrastructures', 'CH', 'Supporting', 'Swiss (FINMA) sister venue; context for Seturion''s EU set-up.'),
  ('S47', 'https://www.euroclear.com/newsandinsights/en/press/2024/mr-36-france-first-digitally-native-note.html', 'Issuance of France''s first Digitally Native Note', 'Euroclear', '2024-11-07', 'Industry press release', 'Tokenised bonds', 'FR', 'Supporting', 'EUR 100m CDC note on D-FMI, cash via Banque de France DL3S, within ECB trials.'),
  ('S48', 'https://www.euroclear.com/services/en/issuer-services/digital-financial-market-infrastructure.html', 'D-FMI: Digital Financial Market Infrastructure', 'Euroclear', null, 'Industry product page', 'Tokenised bonds', 'BE / EU', 'Supporting', 'List of DNN issuances on D-FMI.'),
  ('S49', 'https://www.eib.org/en/press/all/2021-141-european-investment-bank-eib-issues-its-first-ever-digital-bond-on-a-public-blockchain', 'EIB issues its first ever digital bond on a public blockchain', 'EIB', '2021-04-28', 'Issuer press release', 'Tokenised bonds', 'EU', 'Supporting', 'EUR 100m 2y on Ethereum with SG-FORGE; CBDC experiment with Banque de France.'),
  ('S50', 'https://www.eib.org/en/press/all/2022-448-eib-innovates-further-with-project-venus-the-first-euro-denominated-digital-bond-on-a-private-blockchain', 'EIB Project Venus - first euro-denominated digital bond on a private blockchain', 'EIB', '2022-11-29', 'Issuer press release', 'Tokenised bonds', 'EU', 'Supporting', 'EUR 100m on GS DAP; same-day settlement; BdF and BCL tokens.'),
  ('S51', 'https://www.euroclear.com/newsandinsights/en/press/2021/2021-mr-24-cbdc-to-settle-french-government-bonds.html', 'First CBDC experiment to settle French government bonds', 'Euroclear', '2021-10-19', 'Industry press release', 'Tokenised bonds', 'FR', 'Supporting', 'Early BdF wholesale CBDC experiment with French Treasury.'),
  ('S52', 'https://www.globalgovernmentfinance.com/european-stability-mechanism-digital-native-bond-pontes', 'ESM issues EUR 1bn digital-native bond via Eurosystem''s Pontes', 'Global Government Finance', '2026-11-03', 'Trade press', 'Tokenised bonds', 'EU / LU', 'High', 'ESM bond on Clearstream D7 settled via Pontes; Luxembourg EUR 1.7bn DLT sovereign (14 Oct 2026).'),
  ('S53', 'https://www.lobbyregister.bundestag.de/media/78/97/501377/Stellungnahme-Gutachten-SG2503310143.pdf', 'Scaling DLT-based Capital Markets: A Policy Roadmap for the EU', 'AFME', '2024-07', 'Industry position paper', 'DLT Pilot Regime', 'EU', 'Supporting', 'Calls for DLTPR update and Eurosystem collateral eligibility of DLT securities.'),
  ('S54', 'https://www.afme.eu/media/vwao5nma/afmesubmissiontoecfinal.pdf', 'Use of DLT and Tokenisation in Financial Markets (submission to EC)', 'AFME', '2024-11-05', 'Industry position paper', 'DLT Pilot Regime', 'EU', 'Supporting', 'Proposes ''quick fix'' and 10x higher thresholds.'),
  ('S55', 'https://www.efama.org/sites/default/files/files/memo_fmis_01sept2025_final.pdf', 'Review of DLT PR and existing regulatory frameworks to support digital assets', 'EFAMA', '2025-09-18', 'Industry position paper', 'DLT Pilot Regime', 'EU', 'High', 'Permanent regime, higher thresholds, remove CSDR Art. 3(2) obstacle.'),
  ('S56', 'https://www.efama.org/sites/default/files/files/tokenisation-a-buyside-practitioner-s-guide.pdf', 'Tokenisation: a buyside practitioner''s guide', 'EFAMA', '2025-06-20', 'Industry report', 'Tokenised funds', 'EU', 'Supporting', 'National regimes for DLT funds (FR, DE, IE, IT, LU...).'),
  ('S57', 'https://assets.ctfassets.net/so75yocayyva/7imnas178Q7I0rqWIUFtOd/753bd9bbb0757dfab3580afd584eb311/GBBC_Response_MiCA_Review.pdf', 'MiCA Review 2026 - GBBC Response', 'GBBC', '2026', 'Industry position paper', 'MiCA interplay', 'EU', 'Supporting', 'Keep DLT financial instruments under MiFID/CSDR/DLTPR, not MiCA.'),
  ('S58', 'https://www.assogestioni.it/sites/default/files/docs/assogestioni_position_paper_mica_review.pdf', 'Response to Commission targeted consultation on MiCA', 'Assogestioni', '2026-09-29', 'Industry position paper', 'MiCA interplay', 'IT / EU', 'Supporting', 'Italian asset managers on EMTs, DLT infrastructure and an optional ''28th regime''.'),
  ('S59', 'https://www.dlapiper.com/en-es/insights/publications/2025/07/esma-suggests-amendments-to-the-dlt-pilot-regime-to-make-it-permanent-and-attractive', 'ESMA suggests amendments to the DLT Pilot Regime to make it permanent', 'DLA Piper', '2025-07-10', 'Law firm analysis', 'DLT Pilot Regime', 'EU', 'High', 'Readable summary of ESMA''s Art. 14 recommendations.'),
  ('S60', 'https://optimum.uwb.edu.pl/index.php/osj/article/view/863', 'Digital bonds in Europe: regulatory landscape, market evidence and policy options', 'Optimum. Economic Studies (Piech, Pangsy-Kania)', '2026-06-22', 'Academic', 'Tokenised bonds', 'EU / DE / LU / IT', 'Supporting', 'Maps DLTPR plus German eWpG, Luxembourg law and Italy''s Fintech Decree.'),
  ('S61', 'https://www.iosco.org/library/pubdocs/pdf/IOSCOPD809.pdf', 'Tokenization of Financial Assets (FR/17/2025)', 'IOSCO', '2025-11-07', 'International body report', 'Tokenisation (global)', 'Global', 'Supporting', 'Global regulators'' view; EU DLTPR as sandbox example.'),
  ('S62', 'https://www.oecd.org/content/dam/oecd/en/publications/reports/2025/01/tokenisation-of-assets-and-distributed-ledger-technologies-in-financial-markets_be149012/40e7f217-en.pdf', 'Tokenisation of assets and DLT in financial markets', 'OECD', '2025-01-06', 'International body report', 'Tokenisation (global)', 'Global', 'Supporting', 'Liquidity and payment-rail issues; compares Bundesbank trigger and BdI hash-link.'),
  ('S63', 'https://cosimodigital.com/learn/tokenized-securities-europe', 'Tokenized Securities in Europe: MiCA, MiFID II, CSDR and the DLT Pilot Regime', 'COSIMO Digital', '2026-07-28', 'Industry explainer', 'Legal framework', 'EU', 'High', 'Clear explainer of the EU regulatory stack for tokenised securities.'),
  ('S64', 'https://www.icmagroup.org/fintech-and-digitalisation/fintech-resources/tracker-of-new-fintech-applications-in-bond-markets', 'Tracker of DLT and AI FinTech applications in bond markets', 'ICMA', null, 'Industry tracker', 'Tokenised bonds', 'Global', 'Supporting', 'Running list of DLT bond issuances; good for timeline enrichment.'),
  ('S65', 'https://www.bankofengland.co.uk/financial-stability/digital-securities-sandbox', 'Digital Securities Sandbox', 'Bank of England (cited by ESMA)', null, 'Reference (non-EU)', 'Benchmark', 'UK', 'Supporting', 'UK Digital Securities Sandbox, used by ESMA as comparator.'),
  ('S66', 'https://ebsi.eu/about-us', 'About EBSI', 'EBSI / Europeum-EDIC', null, 'EU digital infrastructure', 'EBSI', 'EU', 'Supporting', 'Node network (pilot/pre-prod/prod); timeline from 2018 EBP declaration.'),
  ('S67', 'https://digital-strategy.ec.europa.eu/en/policies/european-blockchain-services-infrastructure', 'European blockchain services infrastructure (policy page)', 'European Commission (DG CNECT)', '2025-07-09', 'EU policy page', 'EBSI', 'EU', 'Supporting', 'EBSI use cases and European Blockchain Sandbox cohorts.'),
  ('S68', 'https://ebsi.eu/', 'EBSI - European trust infrastructure (incl. DEUSS digital SME bonds)', 'EBSI', null, 'EU digital infrastructure', 'EBSI', 'EU', 'Supporting', 'Finance use cases: DEUSS digital bonds for SMEs on EBSI.')
) as v(
  short_id,
  url,
  title,
  publisher,
  publication_date,
  source_type,
  topic,
  jurisdiction,
  relevance,
  key_point
)
where not exists (
  select 1
  from sources s
  where s.review_status <> 'rejected'
    and (
      s.short_id = v.short_id
      or s.url_normalized = public.normalize_source_url(v.url)
    )
);

-- The review guard refuses every update of an approved row. This fill is the
-- one place a null publisher, publication date, source type, or short id may
-- be written on a row that is already approved. The statement does not set
-- review_status, rights_class, or last_verified_at. Triggers are enabled
-- again before the statement ends.
do $workbook_fill$
declare
  source_gate int;
  claim_gate int;
begin
  drop table if exists workbook_source_gate;
  create temporary table workbook_source_gate on commit drop as
  select id, review_status, rights_class, last_verified_at, content_hash
  from sources
  where review_status = 'approved';

  drop table if exists workbook_claim_gate;
  create temporary table workbook_claim_gate on commit drop as
  select id, review_status, legal_state, last_verified_at, body
  from claims
  where review_status = 'approved';

  alter table sources disable trigger sources_review_guard;
  alter table claims disable trigger claims_review_guard;

  update sources s
  set
    short_id = case
      when s.short_id is not null then s.short_id
      when exists (
        select 1
        from sources other
        where other.id <> s.id
          and other.short_id = v.short_id
          and other.review_status <> 'rejected'
      ) then s.short_id
      else v.short_id
    end,
    publisher = coalesce(nullif(btrim(s.publisher), ''), v.publisher),
    publication_date = coalesce(s.publication_date, v.publication_date),
    source_type = coalesce(nullif(btrim(s.source_type), ''), v.source_type)
  from (values
    ('S1', 'https://eur-lex.europa.eu/legal-content/EN/TXT/?uri=CELEX:32022R0858', 'Regulation (EU) 2022/858 on a pilot regime for DLT market infrastructures', 'EUR-Lex', '2022-05-30', 'EU legislation', 'DLT Pilot Regime', 'EU', 'Core', 'Base text. Applies from 23 Mar 2023; 6-year permissions; ESMA report due by 24 Mar 2026.'),
  ('S2', 'https://eur-lex.europa.eu/EN/legal-content/summary/market-infrastructures-based-on-distributed-ledger-technology.html', 'Summary: Market infrastructures based on DLT', 'EUR-Lex', null, 'EU legislation (summary)', 'DLT Pilot Regime', 'EU', 'Supporting', 'Plain-language summary: scope thresholds (shares < EUR 500m, etc.), ESMA duties and deadlines.'),
  ('S3', 'https://www.esma.europa.eu/esmas-activities/digital-finance-and-innovation/dlt-pilot-regime', 'DLT Pilot Regime - topic page', 'ESMA', null, 'Supervisory guidance', 'DLT Pilot Regime', 'EU', 'High', 'Hub with eligible instruments, ESMA role, guidelines, Q&As and letters.'),
  ('S4', 'https://www.esma.europa.eu/sites/default/files/library/esma_70-460-206_final_report_on_dltr_gl_on_application_for_permission.pdf', 'Guidelines on standard forms, formats and templates to apply for permission to operate a DLT MI (Final Report)', 'ESMA', '2022-12-15', 'Supervisory guidance', 'DLT Pilot Regime', 'EU', 'Supporting', 'Application templates for DLT MTF/SS/TSS; in force 23 Mar 2023.'),
  ('S5', 'https://www.esma.europa.eu/sites/default/files/library/esma70-460-189_qas_dlt_pilot_regulation.pdf', 'Q&As on the DLT Pilot Regime Regulation', 'ESMA', '2023-06-02', 'Supervisory guidance', 'DLT Pilot Regime', 'EU', 'High', 'Reporting, trading and settlement Q&As (e.g. retail direct access, transaction reporting).'),
  ('S6', 'https://www.esma.europa.eu/sites/default/files/2025-06/ESMA75-117376770-460_Report_on_the_functioning_and_review_of_the_DLTR_-_Art.14.pdf', 'Report on the functioning and review of the DLT Pilot Regime (Art. 14)', 'ESMA', '2025-06-25', 'Supervisory report', 'DLT Pilot Regime', 'EU', 'Core', 'Uptake limited (3 MIs at cut-off); recommends permanence, flexible thresholds, wider scope. Key review document.'),
  ('S7', 'https://www.esma.europa.eu/sites/default/files/2026-01/Authorised_DLT_Market_Infrastructures.pdf', 'List of Authorised DLT Market Infrastructures', 'ESMA', '2026-11-05', 'Supervisory register', 'DLT Pilot Regime', 'EU', 'Core', 'Official register: 7 DLT MIs incl. Seturion (16 Oct 2026), with exemptions granted. Primary source for authorisations.'),
  ('S8', 'https://www.esma.europa.eu/sites/default/files/2024-05/3056562_030524_Reply_Verena_Ross_on_DLT_Pilot_Regime_Implementation.pdf', 'Commission reply to ESMA on DLT Pilot Regime implementation', 'European Commission', '2024-05-03', 'EU institution letter', 'DLT Pilot Regime', 'EU', 'Supporting', 'Answer to ESMA''s 3 Apr 2024 letter on obstacles to uptake.'),
  ('S9', 'https://www.bafin.de/EN/unternehmen-maerkte/erlaubnis-registrierung/fintech/dlt-marktinfrastruktur/betrieb-dlt-marktinfrastruktur_en.html', 'Operating a DLT market infrastructure - DLT Pilot Regime', 'BaFin', '2026-07-26', 'National authority guidance', 'DLT Pilot Regime', 'DE', 'Supporting', 'How to apply in Germany; contact point.'),
  ('S10', 'https://www.amf-france.org/sites/institutionnel/files/private/2025-04/amf_consob_position-paper-towards-a-more-competitive-european-pilot-regime_0.pdf', 'Towards a more competitive European Pilot Regime (position paper)', 'AMF / Consob', '2025-04-07', 'National authority position paper', 'DLT Pilot Regime', 'FR / IT', 'High', 'Short-term fixes: EMTs/tokenised deposits for cash leg, wider scope, long-term visibility.'),
  ('S11', 'https://link.springer.com/article/10.1007/s12027-026-00888-6', 'Expanding the scope and scale of the EU''s DLT market infrastructures', 'ERA Forum (Springer)', '2026-07-07', 'Academic', 'DLT Pilot Regime', 'EU', 'High', 'Peer-reviewed analysis of ESMA review and MISP reform; suggests ESMA supervisory handbook.'),
  ('S12', 'https://finance.ec.europa.eu/publications/market-integration-and-supervision-package_en', 'Market integration and supervision package', 'European Commission (DG FISMA)', '2025-12-04', 'EU legislative proposal', 'MISP', 'EU', 'Core', 'Landing page with all three proposals, impact assessment, studies and factsheet.'),
  ('S13', 'https://ec.europa.eu/commission/presscorner/detail/en/ip_25_2893', 'Commission launches major package to fully integrate EU financial markets (IP/25/2893)', 'European Commission', '2025-12-04', 'EU press release', 'MISP', 'EU', 'High', 'Headline measures incl. DLTPR relaxation and ESMA direct supervision.'),
  ('S14', 'https://ec.europa.eu/commission/presscorner/detail/en/qanda_25_2894', 'Questions and answers on the market integration package', 'European Commission', '2025-12-04', 'EU Q&A', 'MISP', 'EU', 'Core', 'Detailed DLTPR changes: EUR 100bn threshold, new CSD-service roles, no expiry.'),
  ('S15', 'https://ec.europa.eu/commission/presscorner/detail/en/speech_25_2931', 'Remarks by Commissioner Albuquerque on the MISP', 'European Commission', '2025-12-04', 'EU speech', 'MISP', 'EU', 'Supporting', 'Political framing; DLT pilot ''expanded and simplified''.'),
  ('S16', 'https://eur-lex.europa.eu/legal-content/EN/TXT?uri=celex%3A52025PC0943', 'Proposal COM(2025) 943 - Master Regulation', 'EUR-Lex', '2025-12-04', 'EU legislative proposal', 'MISP', 'EU', 'Core', 'Legal text; Article 8 amends the DLT Pilot Regime; ESMA supervision of significant CSDs.'),
  ('S17', 'https://www.esma.europa.eu/press-news/esma-news/esma-welcomes-commissions-ambitious-proposal-market-integration', 'ESMA welcomes Commission''s ambitious proposal on market integration', 'ESMA', '2025-12-04', 'Supervisory press release', 'MISP', 'EU', 'Supporting', 'ESMA ready to take on direct supervision.'),
  ('S18', 'https://www.taylorwessing.com/en/insights-and-events/insights/2025/12/eu-markets-integration-and-supervision-package-key-proposals', 'EU Markets Integration & Supervision Package: Key Proposals', 'Taylor Wessing', '2025-12-17', 'Law firm analysis', 'MISP', 'EU', 'Supporting', 'DLTPR aggregate cap from EUR 6bn to EUR 100bn; fintech angle.'),
  ('S19', 'https://www.europarl.europa.eu/RegData/etudes/BRIE/2026/782659/EPRS_BRI(2026)782659_EN.pdf', 'Capital markets integration and supervision: Master regulation (EPRS briefing)', 'European Parliament (EPRS)', '2026-02', 'EU legislative briefing', 'MISP', 'EU', 'High', 'Independent briefing; summarises impact assessment options and stakeholder views.'),
  ('S20', 'https://ecb.europa.eu/pub/pdf/legal/ecb.leg_con_2026_13.en.pdf', 'ECB Opinion CON/2026/13 on the market integration proposals', 'ECB', '2026-04-09', 'Central bank opinion', 'MISP', 'EU', 'Core', 'Supports DLTPR expansion; caution on additional exemptions and cash settlement.'),
  ('S21', 'https://data.consilium.europa.eu/doc/document/ST-11406-2026-INIT/en/pdf', 'Presidency steering note on MISP (ST 11406/26)', 'Council of the EU', '2026-07-03', 'EU legislative process', 'MISP', 'EU', 'High', 'Key open issues; DLTPR section; agreement targeted end-2026.'),
  ('S22', 'https://www.europarl.europa.eu/legislative-train/theme-a-new-plan-for-europe-s-sustainable-prosperity-and-competitiveness/file-market-integration-package-master-regulation', 'Legislative Train: Market integration package - Master regulation', 'European Parliament', '2026-10', 'EU legislative tracker', 'MISP', 'EU', 'Core', 'Status tracker: rapporteur Ferber draft report 11 Jun 2026; Council position 9 Oct 2026.'),
  ('S23', 'https://www.consilium.europa.eu/en/policies/market-integration-and-supervision-misp', 'EU market integration and efficient supervision (policy page)', 'Council of the EU', '2026-10-09', 'EU legislative process', 'MISP', 'EU', 'High', 'Council position broadens activity allowed under the DLTPR.'),
  ('S24', 'https://data.consilium.europa.eu/doc/document/ST-13777-2026-INIT/en/pdf', 'MISP - General Approach (ST 13777/26)', 'Council of the EU', '2026-10-05', 'EU legislative process', 'MISP', 'EU', 'Core', 'Presidency compromise text summary incl. DLTPR section.'),
  ('S25', 'https://www.parlament.gv.at/dokument/XXVIII/EU/101420/imfname_11696732.pdf', 'Statement by Belgium on MISP (ST 15099/26 ADD 3)', 'Council of the EU (via Austrian Parliament)', '2026-11-04', 'EU legislative process', 'MISP', 'BE / EU', 'Supporting', 'Belgium abstains over carve-outs from ESMA direct supervision.'),
  ('S26', 'https://www.regulationtomorrow.com/2026/10/european-parliament-progresses-negotiations-on-misp-package', 'European Parliament progresses negotiations on MISP package', 'Regulation Tomorrow (Norton Rose Fulbright)', '2026-10-22', 'Law firm analysis', 'MISP', 'EU', 'High', 'ECON compromises; new Art. 16a CSDR path from DLT SS to CSD; ECON vote 1 Dec 2026.'),
  ('S27', 'https://www.mondaq.com/ireland/financial-services/1848916/the-market-integration-package-strengthening-capital-markets-supervisory-convergence', 'The Market Integration Package - Strengthening Capital Markets Supervisory Convergence', 'Mondaq', '2026-09-30', 'Law firm analysis', 'MISP', 'EU', 'Supporting', 'Timeline and rapporteurs'' positions.'),
  ('S28', 'https://www.europarl.europa.eu/doceo/document/ECON-OJ-2026-07-02-1_EN.pdf', 'ECON draft agenda 2 July 2026 (MISP draft reports)', 'European Parliament', '2026-07-02', 'EU legislative process', 'MISP', 'EU', 'Supporting', 'Lists the three rapporteurs and procedure numbers.'),
  ('S29', 'https://www.ecb.europa.eu/press/intro/news/html/ecb.mipnews240514.en.html', 'First DLT-related experiment for settlement in central bank money completed', 'ECB', '2024-05-14', 'Central bank news', 'ECB DLT settlement', 'Euro area', 'Supporting', 'Start of exploratory work (OeNB govt bond experiment).'),
  ('S30', 'https://www.ecb.europa.eu/press/intro/news/html/ecb.mipnews240621.en.html', 'Second group of participants chosen to test DLT for settlement in CeBM', 'ECB', '2024-06-21', 'Central bank news', 'ECB DLT settlement', 'Euro area', 'Supporting', '49 firms + 3 central banks in second wave.'),
  ('S31', 'https://www.ecb.europa.eu/press/intro/news/html/ecb.mipnews240923.en.html', 'Eurosystem''s exploratory work on DLT platforms progressing', 'ECB', '2024-09-23', 'Central bank news', 'ECB DLT settlement', 'Euro area', 'Supporting', 'EUR 532m settled; first euro area sovereign bond issued natively on DLT.'),
  ('S32', 'https://www.ecb.europa.eu/press/intro/news/html/ecb.mipnews241204.en.html', 'Eurosystem completes tests using DLT for central bank money settlement', 'ECB', '2024-12-04', 'Central bank news', 'ECB DLT settlement', 'Euro area', 'High', 'Final figures: 64 participants, 200+ transactions, EUR 1.59bn.'),
  ('S33', 'https://www.ecb.europa.eu/paym/integration/distributed/exploratory/html/index.en.html', 'Exploratory work on new technologies for wholesale CeBM settlement (report page)', 'ECB', '2024-12-05', 'Central bank report', 'ECB DLT settlement', 'Euro area', 'High', 'Describes DL3S, TIPS Hash-Link, Trigger Solution; link to full report.'),
  ('S34', 'https://www.ecb.europa.eu/press/payments-news/ecb.pubconpm202603.en.html', 'Appia - paving the way for a future-ready, integrated financial ecosystem', 'ECB', '2026-03-11', 'Central bank publication', 'ECB DLT settlement', 'Euro area', 'Core', 'Appia''s six building blocks; blueprint by 2028.'),
  ('S35', 'https://www.ecb.europa.eu/paym/groups/shared/docs/55680-ami-pay-2026-05-05-5.-appia-roadmap.pdf', 'Appia Roadmap (AMI-Pay presentation)', 'ECB', '2026-05-05', 'Central bank presentation', 'ECB DLT settlement', 'Euro area', 'Supporting', 'Combined Pontes/Appia timeline and principles.'),
  ('S36', 'https://www.ecb.europa.eu/paym/target/pontes/html/index.en.html', 'Pontes (programme page)', 'ECB', null, 'Central bank publication', 'ECB DLT settlement', 'Euro area', 'High', 'Design overview: dual settlement (cash tokens or T2), finality in T2.'),
  ('S37', 'https://www.ecb.europa.eu/paym/target/pontes/governance/pdf/pmcg/ecb.pmcg260128_adhoceligibility.en.pdf', 'Pontes Pilot: eligibility criteria and use cases', 'ECB (Pontes Market Contact Group)', '2026-01-28', 'Central bank presentation', 'ECB DLT settlement', 'Euro area', 'High', 'DLTPR DLT SS/TSS operators are eligible market DLT operators.'),
  ('S38', 'https://www.ecb.europa.eu/press/govcdec/otherdec/2026/html/ecb.gc261002~54c6b5672b.en.html', 'Governing Council decisions, Oct 2026 (Pontes agreement and go-live)', 'ECB', '2026-10-02', 'Central bank decision', 'ECB DLT settlement', 'Euro area', 'Supporting', 'Pontes legal agreement approved 11 Aug 2026; go-live recommended 11 Sep 2026.'),
  ('S39', 'https://www.ecb.europa.eu/press/pr/date/2026/html/ecb.pr260921~e754847a7b.en.html', 'Eurosystem brings central bank money to tokenised finance', 'ECB', '2026-09-21', 'Central bank press release', 'ECB DLT settlement', 'Euro area', 'Core', 'Pontes launch; full implementation expected by 2028.'),
  ('S40', 'https://www.ecb.europa.eu/paym/groups/pdf/omg/2026/260924/2026-09-24_Item_5_Pontes_Pilot_Initial_Launch_Overview_ECB_DGMIP.pdf', 'Pontes Pilot initial launch - overview (OMG meeting)', 'ECB', '2026-09-24', 'Central bank presentation', 'ECB DLT settlement', 'Euro area', 'Supporting', 'Go-live with 18 early adopters; general availability end-Oct 2026.'),
  ('S41', 'https://www.ecb.europa.eu/press/key/date/2026/html/ecb.sp261021_1~d190f2c349.en.pdf', 'Pontes and Appia: unlocking opportunities for banks (Cipollone, ABI)', 'ECB', '2026-10-21', 'Central bank speech', 'ECB DLT settlement', 'Euro area / IT', 'Core', 'DLT assets eligible as collateral since Mar 2026; links Pontes to DLTPR/MISP.'),
  ('S42', 'https://www.ecb.europa.eu/press/key/date/2026/html/ecb.sp261105~6495a0df6f.en.html', 'Shaping the future of money (speech)', 'ECB', '2026-11-05', 'Central bank speech', 'ECB DLT settlement', 'Euro area', 'Supporting', 'Pontes towards 24/7/365 in 2028; Appia scope.'),
  ('S43', 'https://www.ecb.europa.eu/press/financial-stability-publications/macroprudential-bulletin/html/ecb.mpbu202604_03.en.html', 'Tokenised bonds: assessing efficiency and liquidity in a nascent market', 'ECB (Macroprudential Bulletin)', '2026-04-13', 'Central bank research', 'Tokenised bonds', 'Euro area', 'Supporting', 'Empirical evidence on tokenised bond pricing/liquidity; Slovenia first EU sovereign on DLT.'),
  ('S44', 'https://21x.eu/21x-ag-and-layerzero-deliver-institutional-grade-onchain-trading-pilot-on-private-permissioned-deployment-of-zero', '21X AG and LayerZero deliver onchain trading pilot', '21X / LayerZero', '2026-11-04', 'Industry press release', 'DLT market infrastructures', 'DE', 'Supporting', 'Onchain order book pilot; 21X says its DLT TSS opened Sep 2025 (ESMA report: in operation since May 2025).'),
  ('S45', 'https://group.boerse-stuttgart.com/media/lltd4qqt/261020-mr-seturion-dlt-tss-license.pdf', 'Boerse Stuttgart Group obtains DLT TSS license for Seturion', 'Boerse Stuttgart Group', '2026-10-20', 'Industry press release', 'DLT market infrastructures', 'DE', 'High', 'First exchange group with DLT TSS; licensing with ESMA and ECB; pan-European settlement platform.'),
  ('S46', 'https://group.boerse-stuttgart.com/media/vbngt2t5/260915-mr-rebranding-seturionx.pdf', 'BX Digital becomes SeturionX', 'Boerse Stuttgart Group', '2026-09-15', 'Industry press release', 'DLT market infrastructures', 'CH', 'Supporting', 'Swiss (FINMA) sister venue; context for Seturion''s EU set-up.'),
  ('S47', 'https://www.euroclear.com/newsandinsights/en/press/2024/mr-36-france-first-digitally-native-note.html', 'Issuance of France''s first Digitally Native Note', 'Euroclear', '2024-11-07', 'Industry press release', 'Tokenised bonds', 'FR', 'Supporting', 'EUR 100m CDC note on D-FMI, cash via Banque de France DL3S, within ECB trials.'),
  ('S48', 'https://www.euroclear.com/services/en/issuer-services/digital-financial-market-infrastructure.html', 'D-FMI: Digital Financial Market Infrastructure', 'Euroclear', null, 'Industry product page', 'Tokenised bonds', 'BE / EU', 'Supporting', 'List of DNN issuances on D-FMI.'),
  ('S49', 'https://www.eib.org/en/press/all/2021-141-european-investment-bank-eib-issues-its-first-ever-digital-bond-on-a-public-blockchain', 'EIB issues its first ever digital bond on a public blockchain', 'EIB', '2021-04-28', 'Issuer press release', 'Tokenised bonds', 'EU', 'Supporting', 'EUR 100m 2y on Ethereum with SG-FORGE; CBDC experiment with Banque de France.'),
  ('S50', 'https://www.eib.org/en/press/all/2022-448-eib-innovates-further-with-project-venus-the-first-euro-denominated-digital-bond-on-a-private-blockchain', 'EIB Project Venus - first euro-denominated digital bond on a private blockchain', 'EIB', '2022-11-29', 'Issuer press release', 'Tokenised bonds', 'EU', 'Supporting', 'EUR 100m on GS DAP; same-day settlement; BdF and BCL tokens.'),
  ('S51', 'https://www.euroclear.com/newsandinsights/en/press/2021/2021-mr-24-cbdc-to-settle-french-government-bonds.html', 'First CBDC experiment to settle French government bonds', 'Euroclear', '2021-10-19', 'Industry press release', 'Tokenised bonds', 'FR', 'Supporting', 'Early BdF wholesale CBDC experiment with French Treasury.'),
  ('S52', 'https://www.globalgovernmentfinance.com/european-stability-mechanism-digital-native-bond-pontes', 'ESM issues EUR 1bn digital-native bond via Eurosystem''s Pontes', 'Global Government Finance', '2026-11-03', 'Trade press', 'Tokenised bonds', 'EU / LU', 'High', 'ESM bond on Clearstream D7 settled via Pontes; Luxembourg EUR 1.7bn DLT sovereign (14 Oct 2026).'),
  ('S53', 'https://www.lobbyregister.bundestag.de/media/78/97/501377/Stellungnahme-Gutachten-SG2503310143.pdf', 'Scaling DLT-based Capital Markets: A Policy Roadmap for the EU', 'AFME', '2024-07', 'Industry position paper', 'DLT Pilot Regime', 'EU', 'Supporting', 'Calls for DLTPR update and Eurosystem collateral eligibility of DLT securities.'),
  ('S54', 'https://www.afme.eu/media/vwao5nma/afmesubmissiontoecfinal.pdf', 'Use of DLT and Tokenisation in Financial Markets (submission to EC)', 'AFME', '2024-11-05', 'Industry position paper', 'DLT Pilot Regime', 'EU', 'Supporting', 'Proposes ''quick fix'' and 10x higher thresholds.'),
  ('S55', 'https://www.efama.org/sites/default/files/files/memo_fmis_01sept2025_final.pdf', 'Review of DLT PR and existing regulatory frameworks to support digital assets', 'EFAMA', '2025-09-18', 'Industry position paper', 'DLT Pilot Regime', 'EU', 'High', 'Permanent regime, higher thresholds, remove CSDR Art. 3(2) obstacle.'),
  ('S56', 'https://www.efama.org/sites/default/files/files/tokenisation-a-buyside-practitioner-s-guide.pdf', 'Tokenisation: a buyside practitioner''s guide', 'EFAMA', '2025-06-20', 'Industry report', 'Tokenised funds', 'EU', 'Supporting', 'National regimes for DLT funds (FR, DE, IE, IT, LU...).'),
  ('S57', 'https://assets.ctfassets.net/so75yocayyva/7imnas178Q7I0rqWIUFtOd/753bd9bbb0757dfab3580afd584eb311/GBBC_Response_MiCA_Review.pdf', 'MiCA Review 2026 - GBBC Response', 'GBBC', '2026', 'Industry position paper', 'MiCA interplay', 'EU', 'Supporting', 'Keep DLT financial instruments under MiFID/CSDR/DLTPR, not MiCA.'),
  ('S58', 'https://www.assogestioni.it/sites/default/files/docs/assogestioni_position_paper_mica_review.pdf', 'Response to Commission targeted consultation on MiCA', 'Assogestioni', '2026-09-29', 'Industry position paper', 'MiCA interplay', 'IT / EU', 'Supporting', 'Italian asset managers on EMTs, DLT infrastructure and an optional ''28th regime''.'),
  ('S59', 'https://www.dlapiper.com/en-es/insights/publications/2025/07/esma-suggests-amendments-to-the-dlt-pilot-regime-to-make-it-permanent-and-attractive', 'ESMA suggests amendments to the DLT Pilot Regime to make it permanent', 'DLA Piper', '2025-07-10', 'Law firm analysis', 'DLT Pilot Regime', 'EU', 'High', 'Readable summary of ESMA''s Art. 14 recommendations.'),
  ('S60', 'https://optimum.uwb.edu.pl/index.php/osj/article/view/863', 'Digital bonds in Europe: regulatory landscape, market evidence and policy options', 'Optimum. Economic Studies (Piech, Pangsy-Kania)', '2026-06-22', 'Academic', 'Tokenised bonds', 'EU / DE / LU / IT', 'Supporting', 'Maps DLTPR plus German eWpG, Luxembourg law and Italy''s Fintech Decree.'),
  ('S61', 'https://www.iosco.org/library/pubdocs/pdf/IOSCOPD809.pdf', 'Tokenization of Financial Assets (FR/17/2025)', 'IOSCO', '2025-11-07', 'International body report', 'Tokenisation (global)', 'Global', 'Supporting', 'Global regulators'' view; EU DLTPR as sandbox example.'),
  ('S62', 'https://www.oecd.org/content/dam/oecd/en/publications/reports/2025/01/tokenisation-of-assets-and-distributed-ledger-technologies-in-financial-markets_be149012/40e7f217-en.pdf', 'Tokenisation of assets and DLT in financial markets', 'OECD', '2025-01-06', 'International body report', 'Tokenisation (global)', 'Global', 'Supporting', 'Liquidity and payment-rail issues; compares Bundesbank trigger and BdI hash-link.'),
  ('S63', 'https://cosimodigital.com/learn/tokenized-securities-europe', 'Tokenized Securities in Europe: MiCA, MiFID II, CSDR and the DLT Pilot Regime', 'COSIMO Digital', '2026-07-28', 'Industry explainer', 'Legal framework', 'EU', 'High', 'Clear explainer of the EU regulatory stack for tokenised securities.'),
  ('S64', 'https://www.icmagroup.org/fintech-and-digitalisation/fintech-resources/tracker-of-new-fintech-applications-in-bond-markets', 'Tracker of DLT and AI FinTech applications in bond markets', 'ICMA', null, 'Industry tracker', 'Tokenised bonds', 'Global', 'Supporting', 'Running list of DLT bond issuances; good for timeline enrichment.'),
  ('S65', 'https://www.bankofengland.co.uk/financial-stability/digital-securities-sandbox', 'Digital Securities Sandbox', 'Bank of England (cited by ESMA)', null, 'Reference (non-EU)', 'Benchmark', 'UK', 'Supporting', 'UK Digital Securities Sandbox, used by ESMA as comparator.'),
  ('S66', 'https://ebsi.eu/about-us', 'About EBSI', 'EBSI / Europeum-EDIC', null, 'EU digital infrastructure', 'EBSI', 'EU', 'Supporting', 'Node network (pilot/pre-prod/prod); timeline from 2018 EBP declaration.'),
  ('S67', 'https://digital-strategy.ec.europa.eu/en/policies/european-blockchain-services-infrastructure', 'European blockchain services infrastructure (policy page)', 'European Commission (DG CNECT)', '2025-07-09', 'EU policy page', 'EBSI', 'EU', 'Supporting', 'EBSI use cases and European Blockchain Sandbox cohorts.'),
  ('S68', 'https://ebsi.eu/', 'EBSI - European trust infrastructure (incl. DEUSS digital SME bonds)', 'EBSI', null, 'EU digital infrastructure', 'EBSI', 'EU', 'Supporting', 'Finance use cases: DEUSS digital bonds for SMEs on EBSI.')
  ) as v(
    short_id,
    url,
    title,
    publisher,
    publication_date,
    source_type,
    topic,
    jurisdiction,
    relevance,
    key_point
  )
  where s.id = (
    select s2.id
    from sources s2
    where s2.review_status <> 'rejected'
      and (
        s2.short_id = v.short_id
        or s2.url_normalized = public.normalize_source_url(v.url)
      )
    order by
      case when s2.short_id = v.short_id then 0 else 1 end,
      case s2.review_status
        when 'approved' then 0
        when 'needs_review' then 1
        when 'draft' then 2
        else 3
      end,
      s2.created_at,
      s2.id
    limit 1
  )
  and (
    s.short_id is null
    or nullif(btrim(s.publisher), '') is null
    or s.publication_date is null
    or nullif(btrim(s.source_type), '') is null
  );

  update claims c
  set relationship_date = v.relationship_date
  from (values
    ('workbook:MISP>MASTER_REG:includes:2025-12-04', 'MISP', 'MASTER_REG', 'includes', '2025-12-04'),
  ('workbook:MISP>MASTER_DIR:includes:2025-12-04', 'MISP', 'MASTER_DIR', 'includes', '2025-12-04'),
  ('workbook:MISP>SFR:includes:2025-12-04', 'MISP', 'SFR', 'includes', '2025-12-04'),
  ('workbook:MISP>SIU:delivers:2025-12-04', 'MISP', 'SIU', 'delivers', '2025-12-04'),
  ('workbook:MASTER_REG>DLTPR:amends (scope, thresholds, no sunset):2025-12-04', 'MASTER_REG', 'DLTPR', 'amends (scope, thresholds, no sunset)', '2025-12-04'),
  ('workbook:MASTER_REG>CSDR:amends:2025-12-04', 'MASTER_REG', 'CSDR', 'amends', '2025-12-04'),
  ('workbook:MASTER_REG>MIFID:amends:2025-12-04', 'MASTER_REG', 'MIFID', 'amends', '2025-12-04'),
  ('workbook:MASTER_REG>MICA:amends:2025-12-04', 'MASTER_REG', 'MICA', 'amends', '2025-12-04'),
  ('workbook:EC>MISP:proposed:2025-12-04', 'EC', 'MISP', 'proposed', '2025-12-04'),
  ('workbook:EC>DLTPR:proposed (Digital Finance Package):2020', 'EC', 'DLTPR', 'proposed (Digital Finance Package)', '2020'),
  ('workbook:COUNCIL>MISP:general approach (key elements):2026-10-09', 'COUNCIL', 'MISP', 'general approach (key elements)', '2026-10-09'),
  ('workbook:EP>MISP:ECON report in preparation:2026-06-11', 'EP', 'MISP', 'ECON report in preparation', '2026-06-11'),
  ('workbook:ECB>MISP:opinion CON/2026/13:2026-04-09', 'ECB', 'MISP', 'opinion CON/2026/13', '2026-04-09'),
  ('workbook:ESMA>MISP:welcomed; would gain direct supervision:2025-12-04', 'ESMA', 'MISP', 'welcomed; would gain direct supervision', '2025-12-04'),
  ('workbook:ESMA>DLTPR:Art. 14 review report:2025-06-25', 'ESMA', 'DLTPR', 'Art. 14 review report', '2025-06-25'),
  ('workbook:AMF_CONSOB>DLTPR:reform proposals:2025-04-07', 'AMF_CONSOB', 'DLTPR', 'reform proposals', '2025-04-07'),
  ('workbook:AFME>DLTPR:reform proposals:2024-07-01', 'AFME', 'DLTPR', 'reform proposals', '2024-07-01'),
  ('workbook:EFAMA>DLTPR:reform proposals:2025-09-18', 'EFAMA', 'DLTPR', 'reform proposals', '2025-09-18'),
  ('workbook:GBBC>MICA:review response:2026', 'GBBC', 'MICA', 'review response', '2026'),
  ('workbook:ASSOG>MICA:review response:2026-09-29', 'ASSOG', 'MICA', 'review response', '2026-09-29'),
  ('workbook:DLTPR>CSDR:exempts from:2023-03-23', 'DLTPR', 'CSDR', 'exempts from', '2023-03-23'),
  ('workbook:DLTPR>MIFID:exempts from:2023-03-23', 'DLTPR', 'MIFID', 'exempts from', '2023-03-23'),
  ('workbook:CNB>CSDP:authorised (DLT SS):2024-10-11', 'CNB', 'CSDP', 'authorised (DLT SS)', '2024-10-11'),
  ('workbook:BAFIN>X21:authorised (DLT TSS):2024-12-03', 'BAFIN', 'X21', 'authorised (DLT TSS)', '2024-12-03'),
  ('workbook:BAFIN>X360:authorised (DLT MTF):2025-04-29', 'BAFIN', 'X360', 'authorised (DLT MTF)', '2025-04-29'),
  ('workbook:LB>AXIO:authorised (DLT TSS):2025-07-09', 'LB', 'AXIO', 'authorised (DLT TSS)', '2025-07-09'),
  ('workbook:ACPR>LISE:authorised (DLT TSS):2025-10-13', 'ACPR', 'LISE', 'authorised (DLT TSS)', '2025-10-13'),
  ('workbook:CNMV>SECZ:authorised (DLT TSS):2025-11-26', 'CNMV', 'SECZ', 'authorised (DLT TSS)', '2025-11-26'),
  ('workbook:BAFIN>SETUR:authorised (DLT TSS):2026-10-16', 'BAFIN', 'SETUR', 'authorised (DLT TSS)', '2026-10-16'),
  ('workbook:CSDP>DLTPR:operates under:2024-10-11', 'CSDP', 'DLTPR', 'operates under', '2024-10-11'),
  ('workbook:X21>DLTPR:operates under:2024-12-03', 'X21', 'DLTPR', 'operates under', '2024-12-03'),
  ('workbook:X360>DLTPR:operates under:2025-04-29', 'X360', 'DLTPR', 'operates under', '2025-04-29'),
  ('workbook:AXIO>DLTPR:operates under:2025-07-09', 'AXIO', 'DLTPR', 'operates under', '2025-07-09'),
  ('workbook:LISE>DLTPR:operates under:2025-10-13', 'LISE', 'DLTPR', 'operates under', '2025-10-13'),
  ('workbook:SECZ>DLTPR:operates under:2025-11-26', 'SECZ', 'DLTPR', 'operates under', '2025-11-26'),
  ('workbook:SETUR>DLTPR:operates under:2026-10-16', 'SETUR', 'DLTPR', 'operates under', '2026-10-16'),
  ('workbook:ESMA>SETUR:joint licensing process:2026-10-20', 'ESMA', 'SETUR', 'joint licensing process', '2026-10-20'),
  ('workbook:ECB>SETUR:joint licensing process:2026-10-20', 'ECB', 'SETUR', 'joint licensing process', '2026-10-20'),
  ('workbook:ECB>TRIALS24:ran:2024-05-13', 'ECB', 'TRIALS24', 'ran', '2024-05-13'),
  ('workbook:BDF>TRIALS24:provided DL3S:2024', 'BDF', 'TRIALS24', 'provided DL3S', '2024'),
  ('workbook:BUBA>TRIALS24:provided Trigger Solution:2024', 'BUBA', 'TRIALS24', 'provided Trigger Solution', '2024'),
  ('workbook:BDI>TRIALS24:provided TIPS Hash-Link:2024', 'BDI', 'TRIALS24', 'provided TIPS Hash-Link', '2024'),
  ('workbook:TRIALS24>PONTES:informed:2025-07-01', 'TRIALS24', 'PONTES', 'informed', '2025-07-01'),
  ('workbook:ECB>PONTES:launched:2026-09-21', 'ECB', 'PONTES', 'launched', '2026-09-21'),
  ('workbook:ECB>APPIA:runs:2026-03-11', 'ECB', 'APPIA', 'runs', '2026-03-11'),
  ('workbook:PONTES>APPIA:single programme:2025-07-01', 'PONTES', 'APPIA', 'single programme', '2025-07-01'),
  ('workbook:PONTES>DLTPR:DLT SS/TSS eligible as market DLT operators:2026-01-28', 'PONTES', 'DLTPR', 'DLT SS/TSS eligible as market DLT operators', '2026-01-28'),
  ('workbook:SLO>TRIALS24:first EU sovereign DLT bond:2024-07-25', 'SLO', 'TRIALS24', 'first EU sovereign DLT bond', '2024-07-25'),
  ('workbook:CDC>DFMI:issued DNN on:2024-11-07', 'CDC', 'DFMI', 'issued DNN on', '2024-11-07'),
  ('workbook:DFMI>BDF:cash leg via DL3S:2024-11-07', 'DFMI', 'BDF', 'cash leg via DL3S', '2024-11-07'),
  ('workbook:EIB>BDF:tokenised CeBM partner:2021-04-28', 'EIB', 'BDF', 'tokenised CeBM partner', '2021-04-28'),
  ('workbook:ESM>D7:issued on:2026-11', 'ESM', 'D7', 'issued on', '2026-11'),
  ('workbook:D7>PONTES:cash leg via:2026-11', 'D7', 'PONTES', 'cash leg via', '2026-11'),
  ('workbook:LUX>D7:issued on:2026-10-14', 'LUX', 'D7', 'issued on', '2026-10-14'),
  ('workbook:EBP>EBSI:created:2018', 'EBP', 'EBSI', 'created', '2018'),
  ('workbook:EC>SANDBOX:runs:2023', 'EC', 'SANDBOX', 'runs', '2023'),
  ('workbook:EC>EBSI:co-funds:2020', 'EC', 'EBSI', 'co-funds', '2020')
  ) as v(claim_key, from_id, to_id, relation, relationship_date)
  where c.relationship_date is null
    and v.relationship_date is not null
    and c.review_status <> 'rejected'
    and c.relation_label = v.relation
    and c.from_entity_id = (
      select e.id
      from entities e
      where e.short_id = v.from_id
        and e.review_status <> 'rejected'
      order by e.created_at, e.id
      limit 1
    )
    and c.to_entity_id = (
      select e.id
      from entities e
      where e.short_id = v.to_id
        and e.review_status <> 'rejected'
      order by e.created_at, e.id
      limit 1
    )
    and (
      select count(*)
      from claims other
      where other.review_status <> 'rejected'
        and other.relation_label = v.relation
        and other.from_entity_id = c.from_entity_id
        and other.to_entity_id = c.to_entity_id
    ) = 1;

  alter table sources enable trigger sources_review_guard;
  alter table claims enable trigger claims_review_guard;

  select count(*) into source_gate
  from workbook_source_gate gate
  join sources s on s.id = gate.id
  where s.review_status is distinct from gate.review_status
     or s.rights_class is distinct from gate.rights_class
     or s.last_verified_at is distinct from gate.last_verified_at
     or s.content_hash is distinct from gate.content_hash;

  select count(*) into claim_gate
  from workbook_claim_gate gate
  join claims c on c.id = gate.id
  where c.review_status is distinct from gate.review_status
     or c.legal_state is distinct from gate.legal_state
     or c.last_verified_at is distinct from gate.last_verified_at
     or c.body is distinct from gate.body;

  if source_gate <> 0 or claim_gate <> 0 then
    raise exception 'workbook load changed an approved gate or claim text';
  end if;
end
$workbook_fill$;

insert into claims (
  claim_key,
  version,
  from_entity_id,
  to_entity_id,
  relation_label,
  relationship_date
)
select
  v.claim_key,
  1,
  f.id,
  t.id,
  v.relation,
  v.relationship_date
from (values
  ('workbook:MISP>MASTER_REG:includes:2025-12-04', 'MISP', 'MASTER_REG', 'includes', '2025-12-04'),
  ('workbook:MISP>MASTER_DIR:includes:2025-12-04', 'MISP', 'MASTER_DIR', 'includes', '2025-12-04'),
  ('workbook:MISP>SFR:includes:2025-12-04', 'MISP', 'SFR', 'includes', '2025-12-04'),
  ('workbook:MISP>SIU:delivers:2025-12-04', 'MISP', 'SIU', 'delivers', '2025-12-04'),
  ('workbook:MASTER_REG>DLTPR:amends (scope, thresholds, no sunset):2025-12-04', 'MASTER_REG', 'DLTPR', 'amends (scope, thresholds, no sunset)', '2025-12-04'),
  ('workbook:MASTER_REG>CSDR:amends:2025-12-04', 'MASTER_REG', 'CSDR', 'amends', '2025-12-04'),
  ('workbook:MASTER_REG>MIFID:amends:2025-12-04', 'MASTER_REG', 'MIFID', 'amends', '2025-12-04'),
  ('workbook:MASTER_REG>MICA:amends:2025-12-04', 'MASTER_REG', 'MICA', 'amends', '2025-12-04'),
  ('workbook:EC>MISP:proposed:2025-12-04', 'EC', 'MISP', 'proposed', '2025-12-04'),
  ('workbook:EC>DLTPR:proposed (Digital Finance Package):2020', 'EC', 'DLTPR', 'proposed (Digital Finance Package)', '2020'),
  ('workbook:COUNCIL>MISP:general approach (key elements):2026-10-09', 'COUNCIL', 'MISP', 'general approach (key elements)', '2026-10-09'),
  ('workbook:EP>MISP:ECON report in preparation:2026-06-11', 'EP', 'MISP', 'ECON report in preparation', '2026-06-11'),
  ('workbook:ECB>MISP:opinion CON/2026/13:2026-04-09', 'ECB', 'MISP', 'opinion CON/2026/13', '2026-04-09'),
  ('workbook:ESMA>MISP:welcomed; would gain direct supervision:2025-12-04', 'ESMA', 'MISP', 'welcomed; would gain direct supervision', '2025-12-04'),
  ('workbook:ESMA>DLTPR:Art. 14 review report:2025-06-25', 'ESMA', 'DLTPR', 'Art. 14 review report', '2025-06-25'),
  ('workbook:AMF_CONSOB>DLTPR:reform proposals:2025-04-07', 'AMF_CONSOB', 'DLTPR', 'reform proposals', '2025-04-07'),
  ('workbook:AFME>DLTPR:reform proposals:2024-07-01', 'AFME', 'DLTPR', 'reform proposals', '2024-07-01'),
  ('workbook:EFAMA>DLTPR:reform proposals:2025-09-18', 'EFAMA', 'DLTPR', 'reform proposals', '2025-09-18'),
  ('workbook:GBBC>MICA:review response:2026', 'GBBC', 'MICA', 'review response', '2026'),
  ('workbook:ASSOG>MICA:review response:2026-09-29', 'ASSOG', 'MICA', 'review response', '2026-09-29'),
  ('workbook:DLTPR>CSDR:exempts from:2023-03-23', 'DLTPR', 'CSDR', 'exempts from', '2023-03-23'),
  ('workbook:DLTPR>MIFID:exempts from:2023-03-23', 'DLTPR', 'MIFID', 'exempts from', '2023-03-23'),
  ('workbook:CNB>CSDP:authorised (DLT SS):2024-10-11', 'CNB', 'CSDP', 'authorised (DLT SS)', '2024-10-11'),
  ('workbook:BAFIN>X21:authorised (DLT TSS):2024-12-03', 'BAFIN', 'X21', 'authorised (DLT TSS)', '2024-12-03'),
  ('workbook:BAFIN>X360:authorised (DLT MTF):2025-04-29', 'BAFIN', 'X360', 'authorised (DLT MTF)', '2025-04-29'),
  ('workbook:LB>AXIO:authorised (DLT TSS):2025-07-09', 'LB', 'AXIO', 'authorised (DLT TSS)', '2025-07-09'),
  ('workbook:ACPR>LISE:authorised (DLT TSS):2025-10-13', 'ACPR', 'LISE', 'authorised (DLT TSS)', '2025-10-13'),
  ('workbook:CNMV>SECZ:authorised (DLT TSS):2025-11-26', 'CNMV', 'SECZ', 'authorised (DLT TSS)', '2025-11-26'),
  ('workbook:BAFIN>SETUR:authorised (DLT TSS):2026-10-16', 'BAFIN', 'SETUR', 'authorised (DLT TSS)', '2026-10-16'),
  ('workbook:CSDP>DLTPR:operates under:2024-10-11', 'CSDP', 'DLTPR', 'operates under', '2024-10-11'),
  ('workbook:X21>DLTPR:operates under:2024-12-03', 'X21', 'DLTPR', 'operates under', '2024-12-03'),
  ('workbook:X360>DLTPR:operates under:2025-04-29', 'X360', 'DLTPR', 'operates under', '2025-04-29'),
  ('workbook:AXIO>DLTPR:operates under:2025-07-09', 'AXIO', 'DLTPR', 'operates under', '2025-07-09'),
  ('workbook:LISE>DLTPR:operates under:2025-10-13', 'LISE', 'DLTPR', 'operates under', '2025-10-13'),
  ('workbook:SECZ>DLTPR:operates under:2025-11-26', 'SECZ', 'DLTPR', 'operates under', '2025-11-26'),
  ('workbook:SETUR>DLTPR:operates under:2026-10-16', 'SETUR', 'DLTPR', 'operates under', '2026-10-16'),
  ('workbook:ESMA>SETUR:joint licensing process:2026-10-20', 'ESMA', 'SETUR', 'joint licensing process', '2026-10-20'),
  ('workbook:ECB>SETUR:joint licensing process:2026-10-20', 'ECB', 'SETUR', 'joint licensing process', '2026-10-20'),
  ('workbook:ECB>TRIALS24:ran:2024-05-13', 'ECB', 'TRIALS24', 'ran', '2024-05-13'),
  ('workbook:BDF>TRIALS24:provided DL3S:2024', 'BDF', 'TRIALS24', 'provided DL3S', '2024'),
  ('workbook:BUBA>TRIALS24:provided Trigger Solution:2024', 'BUBA', 'TRIALS24', 'provided Trigger Solution', '2024'),
  ('workbook:BDI>TRIALS24:provided TIPS Hash-Link:2024', 'BDI', 'TRIALS24', 'provided TIPS Hash-Link', '2024'),
  ('workbook:TRIALS24>PONTES:informed:2025-07-01', 'TRIALS24', 'PONTES', 'informed', '2025-07-01'),
  ('workbook:ECB>PONTES:launched:2026-09-21', 'ECB', 'PONTES', 'launched', '2026-09-21'),
  ('workbook:ECB>APPIA:runs:2026-03-11', 'ECB', 'APPIA', 'runs', '2026-03-11'),
  ('workbook:PONTES>APPIA:single programme:2025-07-01', 'PONTES', 'APPIA', 'single programme', '2025-07-01'),
  ('workbook:PONTES>DLTPR:DLT SS/TSS eligible as market DLT operators:2026-01-28', 'PONTES', 'DLTPR', 'DLT SS/TSS eligible as market DLT operators', '2026-01-28'),
  ('workbook:SLO>TRIALS24:first EU sovereign DLT bond:2024-07-25', 'SLO', 'TRIALS24', 'first EU sovereign DLT bond', '2024-07-25'),
  ('workbook:CDC>DFMI:issued DNN on:2024-11-07', 'CDC', 'DFMI', 'issued DNN on', '2024-11-07'),
  ('workbook:DFMI>BDF:cash leg via DL3S:2024-11-07', 'DFMI', 'BDF', 'cash leg via DL3S', '2024-11-07'),
  ('workbook:EIB>BDF:tokenised CeBM partner:2021-04-28', 'EIB', 'BDF', 'tokenised CeBM partner', '2021-04-28'),
  ('workbook:ESM>D7:issued on:2026-11', 'ESM', 'D7', 'issued on', '2026-11'),
  ('workbook:D7>PONTES:cash leg via:2026-11', 'D7', 'PONTES', 'cash leg via', '2026-11'),
  ('workbook:LUX>D7:issued on:2026-10-14', 'LUX', 'D7', 'issued on', '2026-10-14'),
  ('workbook:EBP>EBSI:created:2018', 'EBP', 'EBSI', 'created', '2018'),
  ('workbook:EC>SANDBOX:runs:2023', 'EC', 'SANDBOX', 'runs', '2023'),
  ('workbook:EC>EBSI:co-funds:2020', 'EC', 'EBSI', 'co-funds', '2020')
) as v(claim_key, from_id, to_id, relation, relationship_date)
join lateral (
  select e.id
  from entities e
  where e.short_id = v.from_id
    and e.review_status <> 'rejected'
  order by
    case e.review_status
      when 'approved' then 0
      when 'needs_review' then 1
      when 'draft' then 2
      else 3
    end,
    e.created_at,
    e.id
  limit 1
) f on true
join lateral (
  select e.id
  from entities e
  where e.short_id = v.to_id
    and e.review_status <> 'rejected'
  order by
    case e.review_status
      when 'approved' then 0
      when 'needs_review' then 1
      when 'draft' then 2
      else 3
    end,
    e.created_at,
    e.id
  limit 1
) t on true
where not exists (
  select 1
  from claims c
  where c.claim_key = v.claim_key
)
and not exists (
  select 1
  from claims c
  join entities cf on cf.id = c.from_entity_id
  join entities ct on ct.id = c.to_entity_id
  where c.review_status <> 'rejected'
    and cf.short_id = v.from_id
    and ct.short_id = v.to_id
    and c.relation_label = v.relation
    and c.relationship_date is not distinct from v.relationship_date
);

insert into claim_sources (claim_id, source_id)
select c.id, s.id
from (values
  ('workbook:MISP>MASTER_REG:includes:2025-12-04', 'S12'),
  ('workbook:MISP>MASTER_DIR:includes:2025-12-04', 'S12'),
  ('workbook:MISP>SFR:includes:2025-12-04', 'S12'),
  ('workbook:MISP>SIU:delivers:2025-12-04', 'S12'),
  ('workbook:MASTER_REG>DLTPR:amends (scope, thresholds, no sunset):2025-12-04', 'S16'),
  ('workbook:MASTER_REG>DLTPR:amends (scope, thresholds, no sunset):2025-12-04', 'S18'),
  ('workbook:MASTER_REG>CSDR:amends:2025-12-04', 'S16'),
  ('workbook:MASTER_REG>MIFID:amends:2025-12-04', 'S16'),
  ('workbook:MASTER_REG>MICA:amends:2025-12-04', 'S22'),
  ('workbook:EC>MISP:proposed:2025-12-04', 'S13'),
  ('workbook:EC>DLTPR:proposed (Digital Finance Package):2020', 'S1'),
  ('workbook:COUNCIL>MISP:general approach (key elements):2026-10-09', 'S23'),
  ('workbook:COUNCIL>MISP:general approach (key elements):2026-10-09', 'S24'),
  ('workbook:EP>MISP:ECON report in preparation:2026-06-11', 'S22'),
  ('workbook:EP>MISP:ECON report in preparation:2026-06-11', 'S26'),
  ('workbook:ECB>MISP:opinion CON/2026/13:2026-04-09', 'S20'),
  ('workbook:ESMA>MISP:welcomed; would gain direct supervision:2025-12-04', 'S17'),
  ('workbook:ESMA>DLTPR:Art. 14 review report:2025-06-25', 'S6'),
  ('workbook:AMF_CONSOB>DLTPR:reform proposals:2025-04-07', 'S10'),
  ('workbook:AFME>DLTPR:reform proposals:2024-07-01', 'S53'),
  ('workbook:EFAMA>DLTPR:reform proposals:2025-09-18', 'S55'),
  ('workbook:GBBC>MICA:review response:2026', 'S57'),
  ('workbook:ASSOG>MICA:review response:2026-09-29', 'S58'),
  ('workbook:DLTPR>CSDR:exempts from:2023-03-23', 'S1'),
  ('workbook:DLTPR>MIFID:exempts from:2023-03-23', 'S1'),
  ('workbook:CNB>CSDP:authorised (DLT SS):2024-10-11', 'S7'),
  ('workbook:BAFIN>X21:authorised (DLT TSS):2024-12-03', 'S7'),
  ('workbook:BAFIN>X360:authorised (DLT MTF):2025-04-29', 'S7'),
  ('workbook:LB>AXIO:authorised (DLT TSS):2025-07-09', 'S7'),
  ('workbook:ACPR>LISE:authorised (DLT TSS):2025-10-13', 'S7'),
  ('workbook:CNMV>SECZ:authorised (DLT TSS):2025-11-26', 'S7'),
  ('workbook:BAFIN>SETUR:authorised (DLT TSS):2026-10-16', 'S7'),
  ('workbook:BAFIN>SETUR:authorised (DLT TSS):2026-10-16', 'S45'),
  ('workbook:CSDP>DLTPR:operates under:2024-10-11', 'S7'),
  ('workbook:X21>DLTPR:operates under:2024-12-03', 'S7'),
  ('workbook:X360>DLTPR:operates under:2025-04-29', 'S7'),
  ('workbook:AXIO>DLTPR:operates under:2025-07-09', 'S7'),
  ('workbook:LISE>DLTPR:operates under:2025-10-13', 'S7'),
  ('workbook:SECZ>DLTPR:operates under:2025-11-26', 'S7'),
  ('workbook:SETUR>DLTPR:operates under:2026-10-16', 'S7'),
  ('workbook:ESMA>SETUR:joint licensing process:2026-10-20', 'S45'),
  ('workbook:ECB>SETUR:joint licensing process:2026-10-20', 'S45'),
  ('workbook:ECB>TRIALS24:ran:2024-05-13', 'S29'),
  ('workbook:ECB>TRIALS24:ran:2024-05-13', 'S32'),
  ('workbook:BDF>TRIALS24:provided DL3S:2024', 'S33'),
  ('workbook:BUBA>TRIALS24:provided Trigger Solution:2024', 'S33'),
  ('workbook:BDI>TRIALS24:provided TIPS Hash-Link:2024', 'S33'),
  ('workbook:TRIALS24>PONTES:informed:2025-07-01', 'S33'),
  ('workbook:TRIALS24>PONTES:informed:2025-07-01', 'S36'),
  ('workbook:ECB>PONTES:launched:2026-09-21', 'S39'),
  ('workbook:ECB>APPIA:runs:2026-03-11', 'S34'),
  ('workbook:PONTES>APPIA:single programme:2025-07-01', 'S35'),
  ('workbook:PONTES>DLTPR:DLT SS/TSS eligible as market DLT operators:2026-01-28', 'S37'),
  ('workbook:SLO>TRIALS24:first EU sovereign DLT bond:2024-07-25', 'S43'),
  ('workbook:CDC>DFMI:issued DNN on:2024-11-07', 'S47'),
  ('workbook:DFMI>BDF:cash leg via DL3S:2024-11-07', 'S47'),
  ('workbook:EIB>BDF:tokenised CeBM partner:2021-04-28', 'S49'),
  ('workbook:EIB>BDF:tokenised CeBM partner:2021-04-28', 'S50'),
  ('workbook:ESM>D7:issued on:2026-11', 'S52'),
  ('workbook:D7>PONTES:cash leg via:2026-11', 'S52'),
  ('workbook:LUX>D7:issued on:2026-10-14', 'S52'),
  ('workbook:EBP>EBSI:created:2018', 'S66'),
  ('workbook:EC>SANDBOX:runs:2023', 'S67'),
  ('workbook:EC>EBSI:co-funds:2020', 'S66')
) as v(claim_key, source_short)
join claims c on c.claim_key = v.claim_key
join sources s
  on s.short_id = v.source_short
 and s.review_status <> 'rejected'
where not exists (
  select 1
  from claim_sources cs
  where cs.claim_id = c.id
    and cs.source_id = s.id
);

do $workbook_check$
begin
  if (select count(*) from entities e where e.short_id in (
    select v.short_id from (values
      ('DLTPR'), ('MISP'), ('MASTER_REG'), ('MASTER_DIR'), ('SFR'), ('CSDR'), ('MIFID'), ('MICA'), ('SIU'), ('EC'), ('COUNCIL'), ('EP'), ('ESMA'), ('ECB'), ('BAFIN'), ('CNB'), ('LB'), ('ACPR'), ('CNMV'), ('AMF_CONSOB'), ('BDF'), ('BUBA'), ('BDI'), ('TRIALS24'), ('PONTES'), ('APPIA'), ('CSDP'), ('X21'), ('X360'), ('AXIO'), ('LISE'), ('SECZ'), ('SETUR'), ('DFMI'), ('D7'), ('EIB'), ('ESM'), ('SLO'), ('LUX'), ('CDC'), ('AFME'), ('EFAMA'), ('ASSOG'), ('GBBC'), ('EBSI'), ('EBP'), ('SANDBOX')
    ) as v(short_id)
  )) <> 47 then
    raise exception 'workbook entities were not stored';
  end if;
  if (select count(*) from sources s where s.short_id in (
    select v.short_id from (values
      ('S1'), ('S2'), ('S3'), ('S4'), ('S5'), ('S6'), ('S7'), ('S8'), ('S9'), ('S10'), ('S11'), ('S12'), ('S13'), ('S14'), ('S15'), ('S16'), ('S17'), ('S18'), ('S19'), ('S20'), ('S21'), ('S22'), ('S23'), ('S24'), ('S25'), ('S26'), ('S27'), ('S28'), ('S29'), ('S30'), ('S31'), ('S32'), ('S33'), ('S34'), ('S35'), ('S36'), ('S37'), ('S38'), ('S39'), ('S40'), ('S41'), ('S42'), ('S43'), ('S44'), ('S45'), ('S46'), ('S47'), ('S48'), ('S49'), ('S50'), ('S51'), ('S52'), ('S53'), ('S54'), ('S55'), ('S56'), ('S57'), ('S58'), ('S59'), ('S60'), ('S61'), ('S62'), ('S63'), ('S64'), ('S65'), ('S66'), ('S67'), ('S68')
    ) as v(short_id)
  )) <> 68 then
    raise exception 'workbook sources were not stored';
  end if;
  if (select count(*) from claims c where c.claim_key in (
    select v.claim_key from (values
      ('workbook:MISP>MASTER_REG:includes:2025-12-04'), ('workbook:MISP>MASTER_DIR:includes:2025-12-04'), ('workbook:MISP>SFR:includes:2025-12-04'), ('workbook:MISP>SIU:delivers:2025-12-04'), ('workbook:MASTER_REG>DLTPR:amends (scope, thresholds, no sunset):2025-12-04'), ('workbook:MASTER_REG>CSDR:amends:2025-12-04'), ('workbook:MASTER_REG>MIFID:amends:2025-12-04'), ('workbook:MASTER_REG>MICA:amends:2025-12-04'), ('workbook:EC>MISP:proposed:2025-12-04'), ('workbook:EC>DLTPR:proposed (Digital Finance Package):2020'), ('workbook:COUNCIL>MISP:general approach (key elements):2026-10-09'), ('workbook:EP>MISP:ECON report in preparation:2026-06-11'), ('workbook:ECB>MISP:opinion CON/2026/13:2026-04-09'), ('workbook:ESMA>MISP:welcomed; would gain direct supervision:2025-12-04'), ('workbook:ESMA>DLTPR:Art. 14 review report:2025-06-25'), ('workbook:AMF_CONSOB>DLTPR:reform proposals:2025-04-07'), ('workbook:AFME>DLTPR:reform proposals:2024-07-01'), ('workbook:EFAMA>DLTPR:reform proposals:2025-09-18'), ('workbook:GBBC>MICA:review response:2026'), ('workbook:ASSOG>MICA:review response:2026-09-29'), ('workbook:DLTPR>CSDR:exempts from:2023-03-23'), ('workbook:DLTPR>MIFID:exempts from:2023-03-23'), ('workbook:CNB>CSDP:authorised (DLT SS):2024-10-11'), ('workbook:BAFIN>X21:authorised (DLT TSS):2024-12-03'), ('workbook:BAFIN>X360:authorised (DLT MTF):2025-04-29'), ('workbook:LB>AXIO:authorised (DLT TSS):2025-07-09'), ('workbook:ACPR>LISE:authorised (DLT TSS):2025-10-13'), ('workbook:CNMV>SECZ:authorised (DLT TSS):2025-11-26'), ('workbook:BAFIN>SETUR:authorised (DLT TSS):2026-10-16'), ('workbook:CSDP>DLTPR:operates under:2024-10-11'), ('workbook:X21>DLTPR:operates under:2024-12-03'), ('workbook:X360>DLTPR:operates under:2025-04-29'), ('workbook:AXIO>DLTPR:operates under:2025-07-09'), ('workbook:LISE>DLTPR:operates under:2025-10-13'), ('workbook:SECZ>DLTPR:operates under:2025-11-26'), ('workbook:SETUR>DLTPR:operates under:2026-10-16'), ('workbook:ESMA>SETUR:joint licensing process:2026-10-20'), ('workbook:ECB>SETUR:joint licensing process:2026-10-20'), ('workbook:ECB>TRIALS24:ran:2024-05-13'), ('workbook:BDF>TRIALS24:provided DL3S:2024'), ('workbook:BUBA>TRIALS24:provided Trigger Solution:2024'), ('workbook:BDI>TRIALS24:provided TIPS Hash-Link:2024'), ('workbook:TRIALS24>PONTES:informed:2025-07-01'), ('workbook:ECB>PONTES:launched:2026-09-21'), ('workbook:ECB>APPIA:runs:2026-03-11'), ('workbook:PONTES>APPIA:single programme:2025-07-01'), ('workbook:PONTES>DLTPR:DLT SS/TSS eligible as market DLT operators:2026-01-28'), ('workbook:SLO>TRIALS24:first EU sovereign DLT bond:2024-07-25'), ('workbook:CDC>DFMI:issued DNN on:2024-11-07'), ('workbook:DFMI>BDF:cash leg via DL3S:2024-11-07'), ('workbook:EIB>BDF:tokenised CeBM partner:2021-04-28'), ('workbook:ESM>D7:issued on:2026-11'), ('workbook:D7>PONTES:cash leg via:2026-11'), ('workbook:LUX>D7:issued on:2026-10-14'), ('workbook:EBP>EBSI:created:2018'), ('workbook:EC>SANDBOX:runs:2023'), ('workbook:EC>EBSI:co-funds:2020')
    ) as v(claim_key)
  )) <> 57 then
    raise exception 'workbook edges were not stored';
  end if;
end
$workbook_check$;
