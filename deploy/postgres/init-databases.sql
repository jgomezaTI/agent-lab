-- Bootstrap isolated development and test databases for AgentLab (NestJS + Prisma)
SELECT 'CREATE DATABASE agentlab_test'
WHERE NOT EXISTS (SELECT FROM pg_database WHERE datname = 'agentlab_test')\gexec
