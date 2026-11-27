#!/bin/bash
# Локальный прогон: пересоздаёт тестовую БД и запускает тесты
P="psql -h /tmp -p 5544 -U postgres -v ON_ERROR_STOP=1 -q"
cd "$(dirname "$0")"
$P -d postgres -c "drop database if exists mogu" -c "create database mogu" 2>/dev/null
$P -d mogu -f 00_supabase_mock.sql 2>/dev/null
$P -d mogu -f ../schema.sql 2>&1 | grep -E 'ERROR' 
$P -d mogu -f 01_tests.sql 2>&1 | grep -E 'OK |FAIL|ERROR|ПРОЙДЕНЫ' | sed 's/^psql:[^ ]* NOTICE:  //'
