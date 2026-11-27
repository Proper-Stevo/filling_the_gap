-- Tests for the two-owner rules. Each "expect fail" block runs in a
-- savepoint so the rest of the script keeps going.
\set ON_ERROR_STOP 0
\set A '''00000000-0000-0000-0000-00000000000a'''
\set B '''00000000-0000-0000-0000-00000000000b'''
\set C '''00000000-0000-0000-0000-00000000000c'''
\set M '''10000000-0000-0000-0000-000000000001'''

BEGIN;
INSERT INTO users(id,email,full_name) VALUES
  (:A,'steven@example.com','Steven'),
  (:B,'sister@example.com','Sister'),
  (:C,'cousin@example.com','Cousin');
INSERT INTO memorials(id,slug,short_code,first_name,last_name,birth_date,death_date,created_by)
  VALUES (:M,'maria-lopez-1948','7KX2P9','Maria','Lopez','1948-03-02','2024-10-11',:A);
INSERT INTO memorial_members(memorial_id,user_id,role,relationship) VALUES
  (:M,:A,'owner','son'), (:M,:B,'owner','daughter'), (:M,:C,'editor','nephew');
COMMIT;

\echo '--- 1. third owner should be BLOCKED'
UPDATE memorial_members SET role='owner' WHERE user_id=:C;

\echo '--- 2. owner approving their own request should be BLOCKED'
INSERT INTO owner_approvals(memorial_id,action,requested_by,decided_by,status,decided_at)
  VALUES (:M,'delete_memorial',:A,:A,'approved',now());

\echo '--- 3. editor requesting a delete should be BLOCKED'
INSERT INTO owner_approvals(memorial_id,action,requested_by) VALUES (:M,'delete_memorial',:C);

\echo '--- 4. owner A requests removal of B, B approves, B removed, request marked executed: should SUCCEED'
BEGIN;
INSERT INTO owner_approvals(id,memorial_id,action,payload,requested_by)
  VALUES ('20000000-0000-0000-0000-000000000001',:M,'remove_owner',json_build_object('user_id',:B),:A);
UPDATE owner_approvals SET decided_by=:B, decided_at=now(), status='approved'
  WHERE id='20000000-0000-0000-0000-000000000001';
DELETE FROM memorial_members WHERE user_id=:B;
UPDATE owner_approvals SET status='executed', executed_at=now()
  WHERE id='20000000-0000-0000-0000-000000000001';
COMMIT;
SELECT action, status FROM owner_approvals;

\echo '--- 5. removing the last owner should be BLOCKED'
DELETE FROM memorial_members WHERE user_id=:A;

\echo '--- 6. bad dates (death before birth) should be BLOCKED'
UPDATE memorials SET death_date='1900-01-01' WHERE id=:M;

\echo '--- 7. the page is hidden until published, then visible'
SELECT count(*) AS visible_before FROM public_memorials;
UPDATE memorials SET status='published', visibility='unlisted', published_at=now() WHERE id=:M;
SELECT count(*) AS visible_after FROM public_memorials;

\echo '--- 8. deleting the memorial cascades and should SUCCEED'
DELETE FROM memorials WHERE id=:M;
SELECT (SELECT count(*) FROM memorial_members) AS members_left,
       (SELECT count(*) FROM owner_approvals) AS approvals_left;