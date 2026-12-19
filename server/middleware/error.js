export default (err, req, res, next) => {
  console.error(err.stack || err.message || err);
  const status = err.status || err.statusCode || 500;
  res.status(status).json({ error: err.message || 'Internal server error' });
};
