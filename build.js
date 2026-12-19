const { frontendBuild } = require('@fsiaonma/elpis');

frontendBuild(process.env._ENV || 'local');
