.PHONY: install demo test up worker web

install:            ## install Python + Node dependencies and the Chromium browser
	pip install -r requirements.txt
	python -m playwright install chromium
	npm install

demo:               ## offline demo: mock data -> reports/demo_brand/report.html
	cd worker && python -m threads_analyzer analyze demo_brand --source mock --target 60

test:               ## run Python + TypeScript unit tests
	cd worker && python -m pytest -q
	npm test

up:                 ## one-command start (web + worker) with Docker
	docker compose up --build

worker:
	cd worker && python -m threads_analyzer worker

web:
	npm run dev
