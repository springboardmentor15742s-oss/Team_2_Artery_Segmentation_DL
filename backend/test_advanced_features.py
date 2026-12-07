"""Read-only HTTP smoke tests for advanced ArteryVision API capabilities.

Run with the local Compose app up. Set ARTERY_TEST_BASE_URL, ARTERY_TEST_EMAIL,
and ARTERY_TEST_PASSWORD to target a different local test instance. The suite
never writes to patient/case/report/audit data.
"""
import json
import os
import unittest
from urllib.error import HTTPError
from urllib.parse import urlencode
from urllib.request import Request, urlopen

BASE = os.getenv('ARTERY_TEST_BASE_URL', 'http://127.0.0.1:8082').rstrip('/')
EMAIL = os.getenv('ARTERY_TEST_EMAIL', 'doctor01@infosys.com')
PASSWORD = os.getenv('ARTERY_TEST_PASSWORD', 'Doctor123!')


def request(path, token=None, method='GET', payload=None):
    headers = {'Accept': 'application/json'}
    body = None
    if payload is not None:
        headers['Content-Type'] = 'application/json'
        body = json.dumps(payload).encode('utf-8')
    if token:
        headers['Authorization'] = 'Bearer ' + token
    req = Request(BASE + path, data=body, headers=headers, method=method)
    try:
        with urlopen(req, timeout=45) as response:
            raw = response.read()
            return response.status, json.loads(raw) if raw else None
    except HTTPError as error:
        raw = error.read()
        try:
            result = json.loads(raw) if raw else None
        except json.JSONDecodeError:
            result = raw.decode('utf-8', errors='replace')
        return error.code, result


class AdvancedFeatureSmokeTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        status, result = request('/api/auth/login', method='POST', payload={'email': EMAIL, 'password': PASSWORD})
        if status != 200:
            raise RuntimeError(f'Clinician login failed with HTTP {status}; configure ARTERY_TEST_EMAIL/PASSWORD.')
        cls.token = result['token']
        case_status, case_result = request('/api/cases', cls.token)
        if case_status != 200:
            raise RuntimeError(f'Case registry returned HTTP {case_status}.')
        cls.cases = case_result.get('cases', [])

    def test_advanced_pages_have_auth_and_capabilities_are_data_backed(self):
        self.assertEqual(request('/api/imaging/advanced-summary')[0], 401)
        status, result = request('/api/imaging/advanced-summary', self.token)
        self.assertEqual(status, 200)
        self.assertIsInstance(result['dataset']['paired2dMaskCount'], int)
        self.assertIn('not computed', result['capabilities']['crossViewCorrespondence'])
        self.assertIn('requires', result['capabilities']['pixelToMillimetreCalibration'])
        self.assertEqual(request('/api/models/monitoring', self.token)[0], 200)

    def test_dashboard_summary_keeps_existing_and_grouped_fields(self):
        status, result = request('/api/dashboard/summary', self.token)
        self.assertEqual(status, 200)
        self.assertEqual(result['totalCases'], result['cases']['total'])
        self.assertEqual(result['pendingCases'], result['cases']['pending'])
        self.assertIn('pendingReviewReports', result)
        self.assertIn('distribution', result)

    def test_pacs_is_not_claimed_without_configured_connection(self):
        status, result = request('/api/pacs/status', self.token)
        self.assertEqual(status, 200)
        self.assertFalse(result['networkQueryEnabled'])
        self.assertFalse(result['pacsConfigured'])

    def test_patient_timeline_access_is_role_restricted(self):
        self.assertEqual(request('/api/patient/timeline', self.token)[0], 403)
        self.assertEqual(request('/api/patient/timeline')[0], 401)

    def test_case_comparison_uses_real_registry_cases(self):
        self.assertTrue(self.cases)
        ids = ','.join(item['id'] for item in self.cases[:2])
        status, result = request('/api/imaging/comparison?' + urlencode({'case_ids': ids}), self.token)
        self.assertEqual(status, 200)
        self.assertLessEqual(len(result['cases']), 2)
        self.assertEqual(result['crossViewCorrespondence'], 'not computed')

    def test_qca_list_is_read_only_and_validation_rejects_invalid_inputs(self):
        status, history = request('/api/qca/measurements', self.token)
        self.assertEqual(status, 200)
        self.assertIsInstance(history['measurements'], list)
        if self.cases:
            case_id = self.cases[0]['id']
            bad_range = request(f'/api/cases/{case_id}/qca-measurements', self.token, 'POST', {
                'referenceVesselDiameter': 2, 'minimumLumenDiameter': 3, 'unit': 'px'})
            self.assertEqual(bad_range[0], 422)
            missing_scale = request(f'/api/cases/{case_id}/qca-measurements', self.token, 'POST', {
                'referenceVesselDiameter': 2, 'minimumLumenDiameter': 1, 'unit': 'mm'})
            self.assertEqual(missing_scale[0], 422)

    def test_paired_unet_models_return_real_heldout_outputs_without_database_writes(self):
        before_status, before = request('/api/dashboard/summary', self.token)
        self.assertEqual(before_status, 200)
        test_status, gallery = request('/api/model/segmentation-gallery?split=test&offset=0&limit=1', self.token)
        self.assertEqual(test_status, 200)
        self.assertTrue(gallery.get('samples'))
        case_id = gallery['samples'][0]['caseId']
        status, result = request(f'/api/models/segmentation-ensemble/{case_id}', self.token)
        self.assertEqual(status, 200, result)
        self.assertEqual(result['split'], 'test')
        self.assertIn('U-Net', result['metricsAgainstReference'])
        self.assertIn('U-Net++', result['metricsAgainstReference'])
        self.assertIn('Probability mean ensemble', result['metricsAgainstReference'])
        self.assertIn('visualization', result['disagreement'])
        self.assertFalse(result['disagreement']['calibratedUncertainty'])
        for name in ('U-Net', 'U-Net++'):
            self.assertIn(name, result['models'])
            self.assertTrue(result['images']['predictions'][name].startswith('data:image/png;base64,'))
        clinical_case = next((item['id'] for item in self.cases if item['id'] != case_id), None)
        if clinical_case:
            rejected_status, _ = request(f'/api/models/segmentation-ensemble/{clinical_case}', self.token)
            self.assertIn(rejected_status, (404, 409))
        after_status, after = request('/api/dashboard/summary', self.token)
        self.assertEqual(after_status, 200)
        self.assertEqual(before['totalCases'], after['totalCases'])
        self.assertEqual(before['totalReports'], after['totalReports'])

    def test_paired_unet_models_return_real_test_outputs_without_changing_records(self):
        before_status, before = request('/api/dashboard/summary', self.token)
        self.assertEqual(before_status, 200)
        gallery_status, gallery = request('/api/model/segmentation-gallery?split=test&offset=0&limit=1', self.token)
        self.assertEqual(gallery_status, 200)
        self.assertTrue(gallery.get('samples'))
        case_id = gallery['samples'][0]['caseId']
        status, result = request(f'/api/models/segmentation-ensemble/{case_id}', self.token)
        self.assertEqual(status, 200, result)
        self.assertEqual(result['split'], 'test')
        self.assertIn('U-Net', result['metricsAgainstReference'])
        self.assertIn('U-Net++', result['metricsAgainstReference'])
        self.assertIn('Probability mean ensemble', result['metricsAgainstReference'])
        self.assertFalse(result['disagreement']['calibratedUncertainty'])
        for name in ('U-Net', 'U-Net++'):
            self.assertTrue(result['images']['predictions'][name].startswith('data:image/png;base64,'))
        other = next((item['id'] for item in self.cases if item['id'] != case_id), None)
        if other:
            rejected_status, _ = request(f'/api/models/segmentation-ensemble/{other}', self.token)
            self.assertIn(rejected_status, (404, 409))
        after_status, after = request('/api/dashboard/summary', self.token)
        self.assertEqual(after_status, 200)
        self.assertEqual(before['totalCases'], after['totalCases'])
        self.assertEqual(before['totalReports'], after['totalReports'])

    def test_existing_model_registry_and_segmentation_gallery_remain_available(self):
        self.assertEqual(request('/api/model/registry', self.token)[0], 200)
        status, gallery = request('/api/model/segmentation-gallery?split=test&offset=0&limit=1', self.token)
        self.assertEqual(status, 200)
        self.assertGreaterEqual(gallery['total'], gallery['count'])
        self.assertGreaterEqual(gallery['count'], 1)


if __name__ == '__main__':
    unittest.main(verbosity=2)
